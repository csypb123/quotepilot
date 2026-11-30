import { NextResponse } from 'next/server';
import { calcQuote, QuoteError, PRODUCTS, computePacking } from '@/lib/quote_calc';
import { queryFreight, type FreightToolResult } from '@/lib/freight_service';
import { getFxForQuote, toCalcFx, type FxToolResult } from '@/lib/fx_service';
import type { ToolEvent } from '@/lib/tool_types';
import { shanghaiNow } from '@/lib/tool_types';

const SUPPORTED_INCOTERMS = ['FOB', 'CFR', 'CIF'];

export async function POST(request: Request) {
  // 工具调用记录：按本单条款与币种决定调用 / 跳过 / 降级
  const toolLog: ToolEvent[] = [];
  let freightResult: FreightToolResult | null = null;
  let fxResult: FxToolResult | null = null;

  try {
    const body = await request.json();
    const { skuCode, quantity, destPort, today, quoteCurrency, incoterm, creditRequest, isSample, fxDrill } = body as {
      skuCode?: string;
      quantity?: number;
      destPort?: string;
      today?: string;
      quoteCurrency?: string;
      incoterm?: string;
      creditRequest?: boolean;
      isSample?: boolean;
      /** 评审演练：模拟实时汇率超时，走同一条降级路径（仅影响本次请求） */
      fxDrill?: boolean;
    };

    if (!skuCode || !quantity || !today) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: '缺少必要参数：skuCode, quantity, today' }, toolLog },
        { status: 400 }
      );
    }

    // ---- 工具：产品目录检索（校验型号） ----
    const productEntry = Object.values(PRODUCTS).find(
      (p) => p.skuCode === String(skuCode || '').trim().toUpperCase()
    );
    if (productEntry) {
      toolLog.push({
        phase: 'quote', tool: 'product_lookup', status: 'ok',
        purpose: `产品目录命中 ${productEntry.skuCode} ${productEntry.model}（MOQ ${productEntry.moq} · ${productEntry.currency} 计价）`,
        params: `SKU ${skuCode} · 数量 ${quantity}`,
        source: '产品目录（5 SKU · V2026-10-A）',
        at: shanghaiNow(),
      });
    } else {
      toolLog.push({
        phase: 'quote', tool: 'product_lookup', status: 'error',
        purpose: `产品目录未命中 ${skuCode}（由算价内核给出最终错误）`,
        params: `SKU ${skuCode}`,
        source: '产品目录（5 SKU · V2026-10-A）',
        at: shanghaiNow(),
      });
    }

    // A2: Validate incoterm
    const inco = String(incoterm || 'CIF').toUpperCase();
    if (!SUPPORTED_INCOTERMS.includes(inco)) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'UNSUPPORTED_INCOTERM',
          message: `本工具只支持 FOB、CFR、CIF 三种贸易术语，${inco} 等门到门条款请转人工确认`,
        },
        toolLog,
      });
    }

    // FOB doesn't require destPort
    if (inco !== 'FOB' && !destPort) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: 'CFR/CIF 报价需要目的港' }, toolLog },
        { status: 400 }
      );
    }

    const quoteCcy = String(quoteCurrency || (productEntry?.currency ?? 'USD')).toUpperCase();
    const goodsCurrency = productEntry?.currency ?? 'USD';
    const sameCurrency = quoteCcy === goodsCurrency;

    // ---- 工具：运价查询（CFR/CIF 按目的港 + 计费毛重查运价；FOB 按规则跳过） ----
    if (inco === 'FOB') {
      toolLog.push({
        phase: 'quote', tool: 'freight_query', status: 'skipped',
        purpose: 'FOB 条款 · 按规则跳过国际运价查询（仅核算商品与本地费用）',
        params: `条款 FOB · 装运港 ${productEntry?.basePort || 'Shanghai'}`,
        source: '规则（条款决策）',
        at: shanghaiNow(),
      });
    } else if (productEntry) {
      // 计费参数：现有包装规则 → 箱数 / 毛重
      const packing = computePacking(skuCode, quantity);
      const fq = queryFreight(destPort || '', packing?.grossWeightKg ?? 0);
      freightResult = fq.result;
      toolLog.push(fq.event);
      if (!fq.result.found) {
        // 缺运价：待人工核价，金额/回信/PI 关闭；汇率按规则跳过不调用
        toolLog.push({
          phase: 'quote', tool: 'fx_query', status: 'skipped',
          purpose: sameCurrency
            ? '报价币种与商品币种一致 · 本单未换汇（按规则跳过）'
            : '运价待人工核价 · 暂缓汇率调用（补齐运价后重算）',
          params: `币种 ${quoteCcy} vs 商品币种 ${goodsCurrency}`,
          source: '规则（条款决策）',
          at: shanghaiNow(),
        });
        return NextResponse.json({
          success: false,
          error: {
            code: 'FREIGHT_NOT_AVAILABLE',
            message: `未找到运价：目的港=${destPort}，毛重=${packing?.grossWeightKg ?? 0}kg。请人工填写运价`,
          },
          toolLog,
          freightResult,
        });
      }
    }

    // ---- 工具：汇率查询（币种一致 → 本单未换汇；不同 → 服务端汇率工具） ----
    let fxParam: { rate?: number; rates?: { EUR?: number; GBP?: number }; source: string; fetchedAt: string } | null = null;
    if (sameCurrency) {
      toolLog.push({
        phase: 'quote', tool: 'fx_query', status: 'skipped',
        purpose: '报价币种与商品币种一致 · 本单未换汇（按规则跳过汇率调用）',
        params: `币种 ${quoteCcy} = 商品币种 ${goodsCurrency}`,
        source: '规则（币种决策）',
        at: shanghaiNow(),
      });
    } else if (productEntry) {
      const pair = `${goodsCurrency}/${quoteCcy}`;
      const fxRes = await getFxForQuote(pair, String(today), !!fxDrill);
      toolLog.push(...fxRes.events);
      if (!fxRes.result || fxRes.result.status === 'pending' || fxRes.result.rate === null) {
        // 无可用快照 → 待确认汇率，暂停报价（金额/回信/PI 不生成）
        return NextResponse.json({
          success: false,
          error: {
            code: 'FX_PENDING',
            message: `待确认汇率：实时汇率不可用（${fxRes.failure?.reason || '未知'}），且无处于有效期内的锁定快照。可稍后重试、更换报价日期或改用 ${goodsCurrency} 报价`,
          },
          toolLog,
          fxResult: fxRes.result,
        });
      }
      fxResult = fxRes.result;
      fxParam = toCalcFx(fxResult);
    }

    const result = calcQuote({
      skuCode,
      quantity,
      destPort,
      today,
      quoteCurrency: quoteCurrency || '',
      incoterm: inco,
      fx: (fxParam || null) as any,
    });

    // A1: Reply draft unit price line follows incoterm
    const incotermPlace = inco === 'FOB' ? result.basePort : result.destPort;
    // A5: Payment terms based on credit_request
    const paymentLine = 'Payment: To be confirmed with our sales team';

    // 统一金额标签：商品明细用商品币种，最终总额用最终报价币种；CIF 不标在阶梯单价后
    const unitSingular = result.unit === 'pcs' ? 'pc' : result.unit.replace(/s$/, '');
    const priceLines = [
      `Goods unit price: ${result.currency} ${result.unitPrice} per ${unitSingular}`,
      `Goods value: ${result.currency} ${result.goodsValue}`,
      `Local charges: ${result.currency} ${result.localCharges}`,
      `FOB ${result.basePort} subtotal: ${result.currency} ${result.fobValue}`,
    ];
    if (inco !== 'FOB') {
      priceLines.push(`Freight to ${result.destPort}: ${result.currency} ${result.freightCost}`);
      priceLines.push(`CFR ${result.destPort} subtotal: ${result.currency} ${result.cfrValue}`);
    }
    if (inco === 'CIF') {
      priceLines.push(`Insurance (0.3% x 110%): ${result.currency} ${result.insuranceCost}`);
    }
    priceLines.push(`${inco} ${incotermPlace} total: ${result.quoteCurrency} ${result.totalAmount}`);

    // 汇率/运价来源行写入回信，便于核对（与明细、PI 引用同一结果对象）
    const provenanceLines: string[] = [];
    if (freightResult?.found) {
      provenanceLines.push(
        `Freight source: ${freightResult.source} (${freightResult.port} ${freightResult.mode}, bracket ${freightResult.weightBracket}, updated ${freightResult.updatedOn})`
      );
    }
    if (fxResult) {
      provenanceLines.push(
        fxResult.status === 'live'
          ? `FX source: ${fxResult.source} (${fxResult.pair} ${fxResult.rate}, provider updated ${fxResult.supplierUpdatedAt || 'unknown'}, fetched ${fxResult.fetchedAt})`
          : `FX source: ${fxResult.source} (${fxResult.pair} ${fxResult.rate}, snapshot ${fxResult.snapshotAt}; live failed: ${fxResult.failureReason})`
      );
    }
    if (!sameCurrency && !fxResult) provenanceLines.push('FX source: n/a');

    const company = body.company as string | undefined;
    // Review-sample annotation (goes into the displayed draft, print and HTML download keep their own marks)
    const sampleNote = isSample
      ? '\n\n【评审样例 · 仅供演示】Review sample for demo only — not for sending.'
      : '';
    const replyDraft = {
      subject: `Re: Quotation for ${result.nameEn} - ${inco} ${incotermPlace}`,
      body:
        `Dear ${company ? 'Sir/Madam at ' + company : 'Sir/Madam'},\n\n` +
        `Thank you for your inquiry. We are pleased to offer the following quotation:\n\n` +
        `Product: ${result.nameEn}\n` +
        `Quantity: ${result.quantity} ${result.unit}\n` +
        priceLines.join('\n') + '\n\n' +
        `Packing: ${result.totalCartons} cartons, Gross Weight: ${result.totalGrossWeightKg} kg\n` +
        `Validity: ${result.validityUntil}\n` +
        paymentLine + `\n` +
        `Delivery: ${result.leadTimeDays} working days after order confirmation\n` +
        `Loading Port: ${result.basePort}\n` +
        (provenanceLines.length ? '\n' + provenanceLines.join('\n') + '\n' : '') + '\n' +
        `Please note this quotation is valid until ${result.validityUntil}. ` +
        `Prices are subject to change after validity period.\n\n` +
        `We look forward to receiving your order.\n\n` +
        `Best regards,\nSales Team` + sampleNote,
    };

    // 报价结果保存本次实际使用的报价日期（回信/明细/PI/打印/下载统一取值）
    return NextResponse.json({
      success: true,
      data: { ...result, quoteDate: today },
      replyDraft,
      toolLog,
      fxResult,
      freightResult,
    });
  } catch (e) {
    if (e instanceof QuoteError) {
      return NextResponse.json({
        success: false,
        error: { code: e.code, message: e.message },
        toolLog,
      });
    }
    return NextResponse.json(
      { success: false, error: { code: 'QUOTE_ERROR', message: '算价失败' }, toolLog },
      { status: 500 }
    );
  }
}

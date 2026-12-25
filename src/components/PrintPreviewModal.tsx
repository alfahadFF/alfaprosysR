import { useMemo } from 'react';
import { X } from 'lucide-react';
import type { PrintJobRecord } from '../shared/domain';
import type { ReceiptModel } from '../shared/receiptFormat';

interface PrintPreviewModalProps {
  job: PrintJobRecord | null;
  onClose: () => void;
}

export function PrintPreviewModal({ job, onClose }: PrintPreviewModalProps) {
  const model = useMemo<ReceiptModel | null>(() => {
    if (!job?.receipt_model_json) return null;
    try {
      return JSON.parse(job.receipt_model_json) as ReceiptModel;
    } catch {
      return null;
    }
  }, [job?.receipt_model_json]);

  if (!job) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">{job.title}</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {job.printer_name} · {job.paper_width} ·{' '}
              {job.status === 'sent'
                ? 'أُرسلت صامتاً للطابعة'
                : job.status === 'failed'
                  ? `فشل الإرسال: ${job.error || ''}`
                  : 'معاينة رقمية داخل النظام'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-slate-900">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto bg-slate-200 flex justify-center">
          {model ? (
            <div
              dir="rtl"
              className="bg-white text-black shadow-md mx-auto box-border leading-[1.25] font-[Tahoma,Arial,sans-serif] border border-slate-300"
              style={{
                width: `${model.widthMm}mm`,
                maxWidth: '100%',
                minHeight: model.minHeightMm ? `${model.minHeightMm}mm` : undefined,
              }}
            >
              {/* Header block matching thermal.js (64mm / 60mm for delivery, space-evenly) */}
              <div
                className="flex flex-col justify-evenly my-[1mm] mb-[2mm]"
                style={{ minHeight: model.isDelivery ? '60mm' : '64mm' }}
              >
                {model.showName && (
                  <div className="font-black text-center" style={{ fontSize: `${model.fonts.title}px` }}>
                    {model.restaurantName}
                  </div>
                )}
                {model.subLine && (
                  <div className="font-bold text-center" style={{ fontSize: `${model.fonts.sub}px` }}>
                    {model.subLine}
                  </div>
                )}
                {model.addrLine && (
                  <div className="font-bold text-center" style={{ fontSize: `${model.fonts.address || model.fonts.sub}px` }}>
                    {model.addrLine}
                  </div>
                )}
                {model.showOrderNo && (
                  <div className="font-black text-center" style={{ fontSize: `${model.fonts.noLabel}px` }}>
                    رقم الطلب:{' '}
                    <span className="leading-[1.1]" style={{ fontSize: `${model.fonts.no}px` }}>
                      {model.orderNo}
                    </span>
                    {model.modifiedMark && (
                      <span className="font-black" style={{ fontSize: `${Math.max(9, Math.round(model.fonts.no * 0.5))}px` }}>
                        m
                      </span>
                    )}
                  </div>
                )}
                {model.showDate && (
                  <div className="font-bold text-center" style={{ fontSize: `${model.fonts.date}px` }}>
                    تاريخ الطلب: {model.dateStr} {model.time12h}
                  </div>
                )}
                {model.isDelivery ? (
                  <>
                    {model.custLine1 && (
                      <div className="font-bold text-center" style={{ fontSize: `${model.fonts.cust}px` }}>
                        {model.custLine1}
                      </div>
                    )}
                    {model.custLine2 && (
                      <div className="font-bold text-center" style={{ fontSize: `${model.fonts.cust}px` }}>
                        {model.custLine2}
                      </div>
                    )}
                  </>
                ) : (
                  model.custSingle && (
                    <div className="font-bold text-center" style={{ fontSize: `${model.fonts.cust}px` }}>
                      {model.custSingle}
                    </div>
                  )
                )}
                {model.typeAr && (
                  <div className="font-black text-center" style={{ fontSize: `${model.fonts.date}px` }}>
                    {model.typeAr}
                  </div>
                )}
                {model.tableLine && (
                  <div className="font-black text-center text-[14px]">
                    {model.tableLine}
                  </div>
                )}
              </div>

              {/* Order Notes — bare bold text above items table, no border/background */}
              {model.showOrderNotes && model.orderNotes && (
                <div
                  className="font-black text-right mx-auto mb-[3mm] w-[calc(100%-1mm)] leading-[1.3]"
                  style={{ fontSize: `${model.fonts.note}px` }}
                >
                  ملاحظات الطلب: {model.orderNotes}
                </div>
              )}

              {/* 5-Column Full-Bordered Items Table (exact config.js column percentages) */}
              <table className="w-[calc(100%-1mm)] border-collapse border border-black mx-auto mb-[10mm] table-fixed">
                <thead>
                  <tr>
                    <th
                      className="border border-black border-b-2 px-[1px] py-[1.5px] font-black text-center leading-[1.2] break-words"
                      style={{ fontSize: `${model.fonts.th}px`, width: `${model.cols.name}%` }}
                    >
                      اسم المادة
                    </th>
                    <th
                      className="border border-black border-b-2 px-[1px] py-[1.5px] font-black text-center leading-[1.2] break-words"
                      style={{ fontSize: `${model.fonts.th}px`, width: `${model.cols.qty}%` }}
                    >
                      الكمية
                    </th>
                    <th
                      className="border border-black border-b-2 px-[1px] py-[1.5px] font-black text-center leading-[1.2] break-words"
                      style={{ fontSize: `${model.fonts.th}px`, width: `${model.cols.price}%` }}
                    >
                      السعر
                    </th>
                    <th
                      className="border border-black border-b-2 px-[1px] py-[1.5px] font-black text-center leading-[1.2] break-words"
                      style={{ fontSize: `${model.fonts.th}px`, width: `${model.cols.total}%` }}
                    >
                      إجمالي
                    </th>
                    <th
                      className="border border-black border-b-2 px-[1px] py-[1.5px] font-black text-center leading-[1.2] break-words"
                      style={{ fontSize: `${model.fonts.th}px`, width: `${model.cols.note}%` }}
                    >
                      ملاحظات
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {model.rows.map((row, idx) => (
                    <tr key={idx}>
                      <td
                        className="border border-black px-[1px] py-[1.5px] font-bold text-center leading-[1.2] break-words"
                        style={{ fontSize: `${model.fonts.name || model.fonts.td}px` }}
                      >
                        {row.nameLines.map((ln, ix) => (
                          <div key={ix}>
                            {ix === 0 && row.hasOffer ? '🎟️ ' : ''}
                            {ix === 0 && row.isFree ? '🎁 ' : ''}
                            {ln}
                          </div>
                        ))}
                      </td>
                      <td
                        className="border border-black px-[1px] py-[1.5px] font-bold text-center leading-[1.2] break-words"
                        style={{ fontSize: `${model.fonts.td}px` }}
                      >
                        {row.qtyText}
                      </td>
                      <td
                        className="border border-black px-[1px] py-[1.5px] font-bold text-center leading-[1.2] break-words"
                        style={{ fontSize: `${model.fonts.td}px` }}
                      >
                        {row.priceText}
                      </td>
                      <td
                        className="border border-black px-[1px] py-[1.5px] font-bold text-center leading-[1.2] break-words"
                        style={{ fontSize: `${model.fonts.td}px` }}
                      >
                        {row.totalText}
                      </td>
                      <td
                        className="border border-black px-[1px] py-[1.5px] font-normal text-center leading-[1.2] break-words"
                        style={{ fontSize: `${model.fonts.itemNote || model.fonts.note}px` }}
                      >
                        {row.noteText}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* 2-Column Bordered Totals Table matching thermal.js */}
              <table className="w-[calc(100%-1mm)] border-collapse border border-black mx-auto mb-[1mm]">
                <tbody>
                  <tr>
                    <td
                      className="border border-black py-[2px] px-[6px] font-bold text-right ps-3 leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sum}px` }}
                    >
                      مجموع الطلب
                    </td>
                    <td
                      className="border border-black py-[2px] px-[6px] font-black text-center leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sumVal}px` }}
                    >
                      {model.subTotalText}
                    </td>
                  </tr>
                  <tr>
                    <td
                      className="border border-black py-[2px] px-[6px] font-bold text-right ps-3 leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sum}px` }}
                    >
                      الحسم
                    </td>
                    <td
                      className="border border-black py-[2px] px-[6px] font-black text-center leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sumVal}px` }}
                    >
                      {model.discountText}
                    </td>
                  </tr>
                  {model.svcTotal > 0 && (
                    <tr>
                      <td
                        className="border border-black py-[2px] px-[6px] font-bold text-right ps-3 leading-[1.2]"
                        style={{ fontSize: `${model.fonts.sum}px` }}
                      >
                        الخدمات
                      </td>
                      <td
                        className="border border-black py-[2px] px-[6px] font-black text-center leading-[1.2]"
                        style={{ fontSize: `${model.fonts.sumVal}px` }}
                      >
                        {model.svcTotalText}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td
                      className="border border-black py-[2px] px-[6px] font-bold text-right ps-3 leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sum}px` }}
                    >
                      الصافي
                    </td>
                    <td
                      className="border border-black py-[2px] px-[6px] font-black text-center leading-[1.2]"
                      style={{ fontSize: `${model.fonts.sumVal}px` }}
                    >
                      {model.grandTotalText}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* Draw code & footer */}
              {model.showDrawCode && model.drawCode && (
                <div
                  className="font-black text-center py-[1mm]"
                  style={{ fontSize: `${Math.max(10, model.fonts.date)}px` }}
                >
                  رمز السحب: {model.drawCode}
                </div>
              )}
              {(model.footerTitle || model.thankYou) && (
                <div className="text-center font-bold" style={{ paddingBottom: `${model.feedMm}mm` }}>
                  {model.footerTitle && (
                    <div style={{ fontSize: `${model.fonts.footerTitle}px` }}>{model.footerTitle}</div>
                  )}
                  {model.thankYou && (
                    <div style={{ fontSize: `${model.fonts.thanks}px` }}>{model.thankYou}</div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <pre
              dir="rtl"
              className={`bg-white border border-slate-300 shadow-sm p-4 rounded-lg font-[Tahoma,Arial,sans-serif] text-xs leading-relaxed whitespace-pre-wrap text-black w-full ${
                job.paper_width === '58mm' ? 'max-w-[240px]' : job.paper_width === 'A4' ? 'max-w-[600px]' : 'max-w-[320px]'
              }`}
            >
              {job.receipt_text}
            </pre>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-white flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-5 bg-[#102A43] text-white rounded-lg text-xs font-bold"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}

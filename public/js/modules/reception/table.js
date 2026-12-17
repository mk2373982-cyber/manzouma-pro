(function initReceptionTableModule(global) {
  'use strict';

  function getStartActionLabel(modality) {
    const mod = String(modality || '').trim().toUpperCase();
    if (mod === 'LAB') return 'سحب العينة';
    if (mod === 'CLINIC') return 'دخول للعيادة';
    if (mod === 'PHYSIO') return 'بدء الجلسة';
    return 'دخول للجهاز';
  }

  function buildStudyRowMenuHtml(s, queueNo) {
    const RIS = global.RIS;
    const imgCount = Number(s.images_count ?? s.image_count) || 0;
    const isSent = s.status === 'in_review';
    const isPacsAllowed = !global.RISFacilityMode || global.RISFacilityMode.isPacsAllowed(null, s);
    const vocab = RIS.getFacilityVocabulary();
    return `
      <div class="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">الملف والمتابعة</div>
      <button type="button" data-action="folder" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>السجل الطبي للمريض</span>
        <span class="text-[10px] text-slate-400">ملف</span>
      </button>
      <button type="button" data-action="folder" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>${isPacsAllowed ? 'إدارة الصور / المرفقات' : 'إدارة المرفقات والمستندات'}</span>
        <span class="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-600 tabular-nums">${imgCount}</span>
      </button>
      <button type="button" data-action="request-edit" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>تعديل بيانات الفحص</span>
      </button>
      ${isPacsAllowed ? `<button type="button" data-action="dicom-viewer" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 flex items-center justify-between gap-2"><span>🩻 عرض الصور (DICOM)</span></button>` : ''}
      ${isPacsAllowed ? `<button type="button" data-action="worklist-push" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-50 flex items-center justify-between gap-2"><span>إرسال إلى Worklist (.wl)</span></button>` : ''}
      ${isPacsAllowed ? `<a href="/api/dicom/worklist-export?study_id=${encodeURIComponent(s.id)}&download=1" class="block w-full text-right px-3 py-1.5 text-xs font-mono font-medium text-slate-500 hover:text-[#0B1F3A] hover:bg-slate-50">تصدير DICOM Worklist</a>` : ''}

      <div class="border-t border-slate-100 my-1"></div>
      <div class="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">التسليم والتواصل</div>
      <button type="button" data-action="whatsapp" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 flex items-center justify-between gap-2">
        <span>تسجيل تسليم النتيجة / واتساب</span>
      </button>
      <button type="button" data-action="wa-referring" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2 ${s.referring_doctor ? '' : 'opacity-40 cursor-not-allowed'}" ${s.referring_doctor ? '' : 'disabled'}>
        <span>إرسال للطبيب المحوّل</span>
      </button>
      ${isSent ? `<button type="button" data-action="send-doctor" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 flex items-center justify-between gap-2">
        <span>إعادة إرسال / تغيير ${RIS.escapeHtml(vocab.specialistTitle || 'الطبيب')}</span>
      </button>` : ''}
      <button type="button" data-action="receipt" data-id="${s.id}" data-queue="${RIS.escapeHtml(String(queueNo || ''))}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>طباعة الإيصال الحراري</span>
      </button>

      <div class="border-t border-slate-200/80 my-1"></div>
      <div class="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-rose-500">إجراءات إدارية</div>
      <button type="button" data-action="request-reschedule" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 flex items-center justify-between gap-2">
        <span>تأجيل الموعد</span>
      </button>
      <button type="button" data-action="request-cancel" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 flex items-center justify-between gap-2">
        <span>إلغاء الفحص</span>
      </button>
      <button type="button" data-action="delete" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-bold text-red-600 hover:text-red-800 hover:bg-red-50 flex items-center justify-between gap-2">
        <span>حذف الحالة نهائياً</span>
      </button>
    `;
  }

  function renderStudyRow(s, { queueNo, formatWaSentTime }) {
    const RIS = global.RIS;
    const st = RIS.statusMeta(s.status);
    const remaining = Number(s.effective_remaining_amount ?? s.remaining_amount) || 0;
    const isCompleted = s.status === 'completed';
    const imgCount = Number(s.image_count) || 0;
    const totalPatientExams = Number(s.patient_study_count) || 1;
    const vocab = RIS.getFacilityVocabulary();
    const isSent = s.status === 'in_review';
    const isCancelledOrRescheduled = s.status === 'cancelled' || s.status === 'rescheduled';
    const pendingApprovals = Number(s.pending_approvals_count) || 0;
    const receiptPrinted = Number(s.receipt_printed_count) > 0;
    const isPacsForRow = !global.RISFacilityMode || global.RISFacilityMode.isPacsAllowed(null, s);

    let primaryActionHtml = '';
    if (isCompleted) {
      primaryActionHtml = `<button type="button" data-action="report" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shadow-sm">طباعة التقرير</button>`;
    } else if (isSent) {
      primaryActionHtml = `<button type="button" data-action="folder" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200/80 rounded-lg transition-colors whitespace-nowrap" title="${isPacsForRow ? 'فتح ملف الحالة والصور والمرفقات' : 'فتح ملف الحالة والمرفقات'}">${isPacsForRow ? 'مراجعة / صور' : 'مراجعة / ملف'}</button>`;
    } else if (!isCancelledOrRescheduled) {
      primaryActionHtml = `<button type="button" data-action="send-doctor" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors whitespace-nowrap shadow-sm">${RIS.escapeHtml(vocab.sendButtonLabel || 'إرسال للطبيب')}</button>`;
    }

    const receiptBtnClass = receiptPrinted
      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200/80';
    const receiptTitle = receiptPrinted
      ? `طباعة الإيصال (طُبع ${Number(s.receipt_printed_count)} مرة)`
      : 'طباعة الإيصال';
    const waFormatted = s.whatsapp_sent_at && typeof formatWaSentTime === 'function'
      ? formatWaSentTime(s.whatsapp_sent_at)
      : '';
    const waTitle = waFormatted
      ? `مشاركة عبر واتساب (آخر محادثة: ${waFormatted})`
      : 'مشاركة عبر واتساب';

    return `
      <tr class="hover:bg-teal-50/35 transition-colors align-top">
        <td class="py-2.5 px-2.5 whitespace-nowrap">
          <button type="button" data-action="folder" data-id="${s.id}" class="text-right group block" title="فتح ملف الحالة بالكامل">
            <div class="font-mono text-sm font-extrabold text-teal-800 group-hover:underline tabular-nums">ID ${RIS.escapeHtml(s.patient_code)}</div>
            <div class="font-mono text-[11px] font-semibold text-[#0B1F3A] mt-0.5">${RIS.escapeHtml(s.accession_number)}</div>
          </button>
          <div class="text-[11px] text-slate-500 mt-0.5 tabular-nums">دور #${queueNo}${totalPatientExams > 1 ? ` · <span class="font-semibold text-teal-700">${totalPatientExams} ${RIS.escapeHtml(vocab.servicePlural)}</span>` : ''}</div>
        </td>
        <td class="py-2.5 px-2.5 max-w-[210px]">
          <div class="font-bold text-[#0B1F3A] leading-snug">${RIS.escapeHtml(s.full_name)}</div>
          <div class="text-xs text-slate-500 mt-0.5 tabular-nums">
            ${RIS.escapeHtml(s.age ?? '—')} سنة · ${RIS.escapeHtml(s.gender || '—')}
            ${s.phone ? ` · <span class="font-mono">${RIS.escapeHtml(s.phone)}</span>` : ''}
          </div>
          ${s.contracted_entity_name ? `<div class="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10.5px] font-bold text-amber-900">جهة: ${RIS.escapeHtml(s.contracted_entity_name)}</div>` : ''}
          ${s.performing_provider_name ? `<div class="text-[11px] text-teal-800 font-bold mt-0.5 truncate" title="${RIS.escapeHtml(s.performing_provider_name)}">المنفذ: ${RIS.escapeHtml(s.performing_provider_name)}</div>` : ''}
          ${s.referring_doctor ? `<div class="text-[11px] text-slate-500 mt-0.5 truncate" title="${RIS.escapeHtml(s.referring_doctor)}">تحويل: ${RIS.escapeHtml(s.referring_doctor)}</div>` : ''}
          ${s.receipt_locked ? `<div class="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-700" title="تم طباعة الإيصال؛ تعديل السعر أو الحذف متاح للمدير فقط">🔒 إيصال مطبوع</div>` : ''}
        </td>
        <td class="py-2.5 px-2.5 max-w-[230px]">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-bold text-teal-700 font-mono">${RIS.escapeHtml(s.modality)}</span>
            <span class="text-slate-300">·</span>
            <span class="text-[11px] font-mono ${imgCount > 0 ? 'text-indigo-700 font-bold' : 'text-slate-400'} tabular-nums">${imgCount} ${isPacsForRow ? 'صور' : 'مرفق'}</span>
            ${isPacsForRow && (s.pacs_status === 'mwl_pushed' || s.worklist_sync_status === 'synced') ? '<span class="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[10px] font-mono font-bold text-sky-700" title="تم إرسال الحالة إلى قائمة Worklist على أجهزة الأشعة">WL Sent</span>' : ''}
            ${typeof RIS.renderWaitTimeBadge === 'function' ? RIS.renderWaitTimeBadge(s) : ''}
            ${s.package_code ? `<span class="px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-[10px] font-mono font-bold text-teal-800">${RIS.escapeHtml(s.package_code)} (${RIS.escapeHtml(s.package_remaining_sessions ?? 0)}/${RIS.escapeHtml(s.package_total_sessions ?? 0)})</span>` : ''}
          </div>
          <div class="text-sm text-slate-800 font-semibold leading-snug">${RIS.escapeHtml(s.study_name)}</div>
          ${s.technician_notes ? `<div class="text-[11px] text-slate-500 mt-0.5 line-clamp-2">${RIS.escapeHtml(s.technician_notes)}</div>` : ''}
        </td>
        <td class="py-2.5 px-2.5 whitespace-nowrap tabular-nums">
          <div class="text-xs text-[#0B1F3A] font-bold font-mono">${RIS.escapeHtml(s.package_id && Number(s.price) === 0 ? `باقة ${RIS.formatCurrency(s.package_total_amount || 0)}` : RIS.formatCurrency(s.price))}</div>
          ${Number(s.discount_amount) > 0
            ? `<div class="text-[11px] text-amber-700 mt-0.5">خصم ${RIS.escapeHtml(RIS.formatCurrency(s.discount_amount))} من ${RIS.escapeHtml(RIS.formatCurrency(s.original_price ?? s.price))}</div>`
            : ''}
          <div class="text-[11px] text-slate-500 mt-0.5">
            مدفوع: <span class="font-mono font-medium text-slate-700">${RIS.escapeHtml(RIS.formatCurrency(s.package_id && Number(s.price) === 0 ? (s.package_paid_amount || 0) : s.paid_amount))}</span>
          </div>
          ${remaining > 0
            ? `<div class="mt-1 flex flex-wrap items-center gap-1">
                <button type="button" data-action="pay" data-id="${s.id}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[11px] font-extrabold text-rose-700 transition-colors">متبقي: ${RIS.escapeHtml(RIS.formatCurrency(remaining))} · سداد</button>
                <button type="button" data-action="collect-installment" data-id="${s.id}" class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[10px] font-extrabold text-teal-800 transition-colors" title="تحصيل دفعة جزئية بالوردية">دفعة</button>
              </div>`
            : `<div class="text-[11px] text-emerald-700 font-medium mt-0.5">خالص · ${RIS.escapeHtml(s.payment_method)}</div>`
          }
        </td>
        <td class="py-2.5 px-2.5 whitespace-nowrap">
          <div class="text-xs ${st.textClass}">${RIS.escapeHtml(st.shortLabel)}</div>
          ${s.delivered_to_patient ? '<div class="text-[10px] text-emerald-700" title="تم فتح المحادثة؛ تأكد من إرسال الملف في واتساب">محاولة فتح محادثة المريض</div>' : ''}
          ${s.delivered_to_doctor ? '<div class="text-[10px] text-emerald-700" title="تم فتح المحادثة؛ تأكد من إرسال الملف في واتساب">محاولة فتح محادثة الطبيب</div>' : ''}
          ${pendingApprovals > 0
            ? `<span class="inline-flex items-center gap-1 mt-1 px-2 py-0.5 text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-full whitespace-nowrap">⏳ بانتظار موافقة المدير</span>`
            : ''}
          ${isSent && s.assigned_doctor_name
            ? `<div class="text-[11px] text-slate-500 mt-0.5 truncate max-w-[130px]" title="${RIS.escapeHtml(s.assigned_doctor_name)}">إلى: ${RIS.escapeHtml(s.assigned_doctor_name)}</div>`
            : ''}
          ${s.status === 'waiting'
            ? `<button type="button" data-action="start" data-id="${s.id}" class="text-[11px] text-slate-500 hover:text-teal-800 underline mt-1 block">${RIS.escapeHtml(getStartActionLabel(s.modality))}</button>`
            : ''}
        </td>
        <td class="py-2.5 px-2.5 whitespace-nowrap text-left">
          <div class="inline-flex items-center justify-end gap-1">
            ${primaryActionHtml}
            <button type="button" data-action="receipt" data-id="${s.id}" data-queue="${queueNo}" class="w-8 h-8 rounded-lg border inline-flex items-center justify-center text-sm transition-colors ${receiptBtnClass}" title="${RIS.escapeHtml(receiptTitle)}" aria-label="${RIS.escapeHtml(receiptTitle)}">🖨️</button>
            <button type="button" data-action="whatsapp" data-id="${s.id}" class="w-8 h-8 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 inline-flex items-center justify-center text-sm transition-colors relative" title="${RIS.escapeHtml(waTitle)}" aria-label="${RIS.escapeHtml(waTitle)}">💬${s.whatsapp_sent_at ? '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 absolute top-1 left-1"></span>' : ''}</button>
            ${remaining > 0 ? `<button type="button" data-action="pay" data-id="${s.id}" class="w-8 h-8 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 inline-flex items-center justify-center text-sm transition-colors" title="تحصيل المتبقي (${RIS.escapeHtml(RIS.formatCurrency(remaining))})" aria-label="تحصيل المتبقي">💳</button>` : ''}
            <button type="button" data-action="open-row-menu" data-id="${s.id}" data-queue="${queueNo}" class="w-8 h-8 rounded-lg border border-slate-200/90 bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center justify-center text-base font-bold leading-none transition-colors" title="المزيد من الإجراءات" aria-label="المزيد من الإجراءات" aria-haspopup="menu" aria-expanded="false">⋮</button>
          </div>
        </td>
      </tr>
    `;
  }

  function renderStudiesTable(tbodyEl, rows, { formatWaSentTime } = {}) {
    if (!tbodyEl) return;
    if (!rows || !rows.length) {
      tbodyEl.innerHTML = `
        <tr>
          <td colspan="6" class="py-12 text-center">
            <div class="text-sm font-medium text-slate-600">لا توجد حالات مطابقة حالياً</div>
            <div class="text-xs text-slate-400 mt-1">ابدأ بتسجيل أول حالة من استمارة الاستقبال لإصدار رقم الفحص والإيصال</div>
          </td>
        </tr>
      `;
      return;
    }

    const totalToday = rows.length;
    tbodyEl.innerHTML = rows
      .map((s, idx) => renderStudyRow(s, { queueNo: totalToday - idx, formatWaSentTime }))
      .join('');
  }

  global.ReceptionTable = {
    buildStudyRowMenuHtml,
    renderStudyRow,
    renderStudiesTable
  };
})(window);

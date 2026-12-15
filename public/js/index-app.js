(function () {
  'use strict';

  const state = {
    studies: [],
    studiesMap: new Map(),
    presets: [],
    dateFilter: 'today',
    modalityFilter: '',
    statusFilter: '',
    searchQuery: '',
    autoRefresh: true,
    refreshTimer: null,
    lastCreatedStudy: null,
    globalSearchDebounce: null,
    duplicateCheckDebounce: null,
    duplicateMatches: [],
    requestChangeSnapshot: null,
    activeFolderStudyId: null,
    activeFolderPatient: null,
    activeFolderHistory: [],
    activeFolderImages: [],
    priorAttachments: [],
    activeDoctors: [],
    preferredBaseOrigin: window.location.origin
  };

  const els = {
    todayDateDisplay: document.getElementById('todayDateDisplay'),
    kpiCollected: document.getElementById('kpiCollected'),
    kpiTotalRevenue: document.getElementById('kpiTotalRevenue'),
    kpiExpenses: document.getElementById('kpiExpenses'),
    kpiExpensesCount: document.getElementById('kpiExpensesCount'),
    kpiNetCash: document.getElementById('kpiNetCash'),
    kpiNetCashNote: document.getElementById('kpiNetCashNote'),
    kpiAwaitingReport: document.getElementById('kpiAwaitingReport'),
    lastRefreshLabel: document.getElementById('lastRefreshLabel'),

    caseIdLookupForm: document.getElementById('caseIdLookupForm'),
    caseIdLookupInput: document.getElementById('caseIdLookupInput'),
    caseIdLookupBtn: document.getElementById('caseIdLookupBtn'),
    caseIdLookupResults: document.getElementById('caseIdLookupResults'),
    quickPresetsContainer: document.getElementById('quickPresetsContainer'),

    duplicatePatientAlert: document.getElementById('duplicatePatientAlert'),
    duplicatePatientList: document.getElementById('duplicatePatientList'),
    dismissDuplicateAlertBtn: document.getElementById('dismissDuplicateAlertBtn'),
    selectedPatientBanner: document.getElementById('selectedPatientBanner'),
    selectedPatientBannerName: document.getElementById('selectedPatientBannerName'),
    selectedPatientBannerCode: document.getElementById('selectedPatientBannerCode'),
    clearSelectedPatientBtn: document.getElementById('clearSelectedPatientBtn'),

    studyForm: document.getElementById('studyForm'),
    selectedPatientId: document.getElementById('selected_patient_id'),
    fullName: document.getElementById('full_name'),
    patientEnglishName: document.getElementById('patientEnglishName'),
    age: document.getElementById('age'),
    gender: document.getElementById('gender'),
    phone: document.getElementById('phone'),
    referringDoctor: document.getElementById('referring_doctor'),
    referringDoctorPhone: document.getElementById('referring_doctor_phone'),
    referringDoctorSuggestions: document.getElementById('referringDoctorSuggestions'),
    referringDoctorHint: document.getElementById('referringDoctorHint'),
    modality: document.getElementById('modality'),
    studyName: document.getElementById('study_name'),
    price: document.getElementById('price'),
    originalPrice: document.getElementById('original_price'),
    discountAmount: document.getElementById('discount_amount'),
    paidAmount: document.getElementById('paid_amount'),
    remainingDisplay: document.getElementById('remaining_amount_display'),
    paymentMethod: document.getElementById('payment_method'),
    technicianNotes: document.getElementById('technician_notes'),
    payFullBtn: document.getElementById('payFullBtn'),
    resetFormBtn: document.getElementById('resetFormBtn'),
    submitStudyBtn: document.getElementById('submitStudyBtn'),
    printLastReceiptBtn: document.getElementById('printLastReceiptBtn'),
    addVisitItemBtn: document.getElementById('addVisitItemBtn'),
    visitItemsContainer: document.getElementById('visitItemsContainer'),
    visitServiceCatalog: document.getElementById('visitServiceCatalog'),
    visitItemsCount: document.getElementById('visitItemsCount'),
    visitTotalsPrice: document.getElementById('visitTotalsPrice'),
    visitTotalsDiscount: document.getElementById('visitTotalsDiscount'),
    visitTotalsPaid: document.getElementById('visitTotalsPaid'),
    visitTotalsRemaining: document.getElementById('visitTotalsRemaining'),

    studiesTableBody: document.getElementById('studiesTableBody'),
    statusFilterSelect: document.getElementById('statusFilterSelect'),
    tableSearchInput: document.getElementById('tableSearchInput'),
    toggleAutoRefreshBtn: document.getElementById('toggleAutoRefreshBtn'),
    manualRefreshBtn: document.getElementById('manualRefreshBtn'),

    paymentModal: document.getElementById('paymentModal'),
    paymentUpdateForm: document.getElementById('paymentUpdateForm'),
    paymentModalSubtitle: document.getElementById('paymentModalSubtitle'),
    payModalStudyId: document.getElementById('pay_modal_study_id'),

    requestChangeModal: document.getElementById('requestChangeModal'),
    closeRequestChangeModalBtn: document.getElementById('closeRequestChangeModalBtn'),
    closeRequestChangeModalBtn2: document.getElementById('closeRequestChangeModalBtn2'),
    requestChangeForm: document.getElementById('requestChangeForm'),
    requestChangeSubtitle: document.getElementById('rcModalSubtitle'),
    rcStudyId: document.getElementById('rc_study_id'),
    rcRequestType: document.getElementById('rc_request_type'),
    rcFullName: document.getElementById('rc_full_name'),
    rcAge: document.getElementById('rc_age'),
    rcPhone: document.getElementById('rc_phone'),
    rcReferringDoctor: document.getElementById('rc_referring_doctor'),
    rcModality: document.getElementById('rc_modality'),
    rcStudyName: document.getElementById('rc_study_name'),
    rcPrice: document.getElementById('rc_price'),
    rcOriginalPrice: document.getElementById('rc_original_price'),
    rcDiscountAmount: document.getElementById('rc_discount_amount'),
    rcPaid: document.getElementById('rc_paid'),
    rcPaymentMethod: document.getElementById('rc_payment_method'),
    rcScheduledDate: document.getElementById('rc_scheduled_date'),
    rcRefundAmount: document.getElementById('rc_refund_amount'),
    rcRefundMethod: document.getElementById('rc_refund_method'),
    rcReason: document.getElementById('rc_reason'),
    rcManagerPin: document.getElementById('rc_manager_pin'),
    rcManagerPinRow: document.getElementById('rcManagerPinRow'),
    rcEditFields: document.getElementById('rcEditFields'),
    rcRescheduleFields: document.getElementById('rcRescheduleFields'),
    rcCancelFields: document.getElementById('rcCancelFields'),
    rcSubmitBtn: document.getElementById('rcSubmitBtn'),

    managerPinModal: document.getElementById('managerPinModal'),
    managerPinForm: document.getElementById('managerPinForm'),
    managerPinInput: document.getElementById('manager_pin_input'),
    managerPinMessage: document.getElementById('mpModalMessage'),
    closeManagerPinModalBtn: document.getElementById('closeManagerPinModalBtn'),

    expenseModal: document.getElementById('expenseModal'),
    expenseForm: document.getElementById('expenseForm'),
    expenseModalSubtitle: document.getElementById('expenseModalSubtitle'),
    expenseAmount: document.getElementById('expense_amount'),
    expenseCategory: document.getElementById('expense_category'),
    expenseDescription: document.getElementById('expense_description'),
    expenseSubmitBtn: document.getElementById('expenseSubmitBtn'),
    expenseModalTotal: document.getElementById('expenseModalTotal'),
    expenseModalList: document.getElementById('expenseModalList'),
    openExpenseModalBtn: document.getElementById('openExpenseModalBtn'),
    closeExpenseModalBtn: document.getElementById('closeExpenseModalBtn'),
    closeExpenseModalBtn2: document.getElementById('closeExpenseModalBtn2'),
    payModalPrice: document.getElementById('pay_modal_price'),
    payModalRemaining: document.getElementById('pay_modal_remaining'),
    payModalPaid: document.getElementById('pay_modal_paid'),
    payModalMethod: document.getElementById('pay_modal_method'),
    closePaymentModalBtn: document.getElementById('closePaymentModalBtn'),

    reportApprovedAlert: document.getElementById('reportApprovedAlert'),
    reportApprovedAlertText: document.getElementById('reportApprovedAlertText'),
    reportApprovedOpenBtn: document.getElementById('reportApprovedOpenBtn'),
    reportApprovedCloseBtn: document.getElementById('reportApprovedCloseBtn'),

    studyFolderModal: document.getElementById('studyFolderModal'),
    closeFolderModalBtn: document.getElementById('closeFolderModalBtn'),
    folderCaseIdBadge: document.getElementById('folderCaseIdBadge'),
    folderCopyCaseIdBtn: document.getElementById('folderCopyCaseIdBtn'),
    folderAddNewExamBtn: document.getElementById('folderAddNewExamBtn'),
    folderHistorySection: document.getElementById('folderHistorySection'),
    folderHistoryCount: document.getElementById('folderHistoryCount'),
    folderMergeArchiveBtn: document.getElementById('folderMergeArchiveBtn'),
    folderHistoryList: document.getElementById('folderHistoryList'),
    folderAccession: document.getElementById('folderAccession'),
    folderPatientCode: document.getElementById('folderPatientCode'),
    folderModality: document.getElementById('folderModality'),
    folderModalTitle: document.getElementById('folderModalTitle'),
    folderStudyName: document.getElementById('folderStudyName'),
    folderDiskPath: document.getElementById('folderDiskPath'),
    folderReportStatusText: document.getElementById('folderReportStatusText'),
    folderApprovedPdfLink: document.getElementById('folderApprovedPdfLink'),
    folderImageCountText: document.getElementById('folderImageCountText'),
    folderPhoneMeta: document.getElementById('folderPhoneMeta'),
    folderPrintReportBtn: document.getElementById('folderPrintReportBtn'),
    folderQueueOutboxBtn: document.getElementById('folderQueueOutboxBtn'),
    folderWhatsappLink: document.getElementById('folderWhatsappLink'),
    folderDownloadPdfBtn: document.getElementById('folderDownloadPdfBtn'),
    folderDownloadPdfLabel: document.getElementById('folderDownloadPdfLabel'),
    folderNotifyDoctorBtn: document.getElementById('folderNotifyDoctorBtn'),
    folderMissingPhoneBar: document.getElementById('folderMissingPhoneBar'),
    folderQuickPhoneInput: document.getElementById('folderQuickPhoneInput'),
    folderSaveQuickPhoneBtn: document.getElementById('folderSaveQuickPhoneBtn'),
    folderPickFilesBtn: document.getElementById('folderPickFilesBtn'),
    folderPrintUnifiedBtn: document.getElementById('folderPrintUnifiedBtn'),
    folderFileInput: document.getElementById('folderFileInput'),
    folderRefDocName: document.getElementById('folderRefDocName'),
    folderRefDocHint: document.getElementById('folderRefDocHint'),
    folderRefDocPhoneInput: document.getElementById('folderRefDocPhoneInput'),
    folderRefDocSaveBtn: document.getElementById('folderRefDocSaveBtn'),
    folderRefDocWaBtn: document.getElementById('folderRefDocWaBtn'),
    folderDocumentsWrap: document.getElementById('folderDocumentsWrap'),
    folderDocumentsList: document.getElementById('folderDocumentsList'),
    folderDocumentsCount: document.getElementById('folderDocumentsCount'),
    folderDropzone: document.getElementById('folderDropzone'),
    folderUploadProgressWrap: document.getElementById('folderUploadProgressWrap'),
    folderUploadProgressLabel: document.getElementById('folderUploadProgressLabel'),
    folderUploadProgressPct: document.getElementById('folderUploadProgressPct'),
    folderUploadProgressBar: document.getElementById('folderUploadProgressBar'),
    folderGallerySubCount: document.getElementById('folderGallerySubCount'),
    folderImagesGrid: document.getElementById('folderImagesGrid'),
    priorAttachmentsCard: document.getElementById('priorAttachmentsCard'),
    priorAttachmentsCount: document.getElementById('priorAttachmentsCount'),
    priorProLockedBtn: document.getElementById('priorProLockedBtn'),
    priorAttachmentsActive: document.getElementById('priorAttachmentsActive'),
    priorPickFilesBtn: document.getElementById('priorPickFilesBtn'),
    priorMobileQrBtn: document.getElementById('priorMobileQrBtn'),
    priorDropzone: document.getElementById('priorDropzone'),
    priorFileInput: document.getElementById('priorFileInput'),
    priorUploadProgressWrap: document.getElementById('priorUploadProgressWrap'),
    priorUploadProgressLabel: document.getElementById('priorUploadProgressLabel'),
    priorUploadProgressPct: document.getElementById('priorUploadProgressPct'),
    priorUploadProgressBar: document.getElementById('priorUploadProgressBar'),
    priorAttachmentsList: document.getElementById('priorAttachmentsList'),
    priorMobileQrModal: document.getElementById('priorMobileQrModal'),
    priorMobileQrCloseBtn: document.getElementById('priorMobileQrCloseBtn'),
    priorMobileQrImg: document.getElementById('priorMobileQrImg'),
    priorMobileQrUrl: document.getElementById('priorMobileQrUrl'),
    priorMobileQrTtl: document.getElementById('priorMobileQrTtl'),
    priorMobileQrPatient: document.getElementById('priorMobileQrPatient')
  };

  // Display live Arabic date in Hero
  els.todayDateDisplay.textContent = new Date().toLocaleDateString('ar-EG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // ─── Visual Modality & Payment Selectors ────────────────────────────────

  function setSelectedModality(mod) {
    els.modality.value = mod;
    document.querySelectorAll('[data-modality-pick]').forEach((tile) => {
      const active = tile.dataset.modalityPick === mod;
      tile.classList.toggle('is-selected', active);
      const svg = tile.querySelector('svg');
      if (svg) {
        svg.classList.toggle('text-teal-700', active);
        svg.classList.toggle('text-slate-500', !active);
      }
    });
    if (RIS.facilityMode && typeof RIS.facilityMode.updatePerformingProviderFieldUI === 'function') {
      RIS.facilityMode.updatePerformingProviderFieldUI(document, RIS.getCenterSettings(), mod);
    }
  }

  document.querySelectorAll('[data-modality-pick]').forEach((tile) => {
    tile.addEventListener('click', () => setSelectedModality(tile.dataset.modalityPick));
  });

  function setSelectedPaymentMethod(method) {
    els.paymentMethod.value = method;
    document.querySelectorAll('[data-pay-pick]').forEach((chip) => {
      const active = chip.dataset.payPick === method;
      chip.classList.toggle('is-selected', active);
      chip.classList.toggle('text-slate-700', !active);
    });
  }

  document.querySelectorAll('[data-pay-pick]').forEach((chip) => {
    chip.addEventListener('click', () => setSelectedPaymentMethod(chip.dataset.payPick));
  });

  // ─── Financial Live Auto-Calc (السعر الأصلي → الخصم → التكلفة الصافية → المدفوع → المتبقي) ──

  function netPrice() {
    const originalVal = Math.max(0, Number(els.originalPrice.value) || 0);
    const discountVal = Math.max(0, Number(els.discountAmount.value) || 0);
    return Math.max(0, Math.round((originalVal - discountVal) * 100) / 100);
  }

  function updateFinancialDisplay() {
    const discountVal = Math.max(0, Number(els.discountAmount.value) || 0);
    const priceVal = netPrice();
    const paidVal = els.paidAmount.value === '' ? 0 : Math.max(0, Number(els.paidAmount.value) || 0);
    const rem = Math.max(0, Math.round((priceVal - paidVal) * 100) / 100);

    els.price.value = RIS.formatCurrency(priceVal);
    els.price.className = discountVal > 0
      ? 'atelier-input font-mono font-bold text-teal-700 tabular-nums bg-teal-50/60 border-teal-200'
      : 'atelier-input font-mono font-bold text-emerald-700 tabular-nums bg-emerald-50/50 border-emerald-200/80';

    els.remainingDisplay.value = RIS.formatCurrency(rem);
    els.remainingDisplay.className = rem > 0
      ? 'atelier-input font-mono font-bold text-amber-800 tabular-nums bg-amber-50 border-amber-200'
      : 'atelier-input font-mono font-bold text-emerald-700 tabular-nums bg-emerald-50/50 border-emerald-200/80';
    updateVisitTotals();
  }

  els.originalPrice?.addEventListener('input', () => {
    if (els.paidAmount.dataset.manual !== '1') {
      els.paidAmount.value = netPrice();
    }
    updateFinancialDisplay();
  });

  els.discountAmount?.addEventListener('input', () => {
    if (els.paidAmount.dataset.manual !== '1') {
      els.paidAmount.value = netPrice();
    }
    updateFinancialDisplay();
  });

  els.paidAmount?.addEventListener('input', () => {
    els.paidAmount.dataset.manual = '1';
    updateFinancialDisplay();
  });

  els.payFullBtn?.addEventListener('click', () => {
    els.paidAmount.value = netPrice() || '0';
    els.paidAmount.dataset.manual = '0';
    updateFinancialDisplay();
  });

  // ─── Multi-Item Visit: add/remove extra studies-services of the SAME visit ──
  let extraItemSeq = 0;

  function facilityModeConfigSafe() {
    try {
      return (window.RIS.facilityMode && window.RIS.facilityMode.getModeConfig && window.RIS.facilityMode.getModeConfig()) || null;
    } catch (_) { return null; }
  }

  function extraItemTemplate(no) {
    const cfg = facilityModeConfigSafe();
    const modalities = (cfg && cfg.modalities) || ['X-Ray', 'CT', 'MRI', 'US', 'LAB', 'CLINIC', 'PHYSIO'];
    const metaApi = (window.RIS.facilityMode && window.RIS.facilityMode.MODALITY_META) || {};
    const modalityOptions = modalities.map((m) => {
      const meta = metaApi[m];
      return `<option value="${RIS.escapeHtml(m)}">${RIS.escapeHtml(m)}${meta && meta.labelAr ? ` — ${RIS.escapeHtml(meta.labelAr)}` : ''}</option>`;
    }).join('');
    const paymentOptions = ['Cash', 'InstaPay', 'Card', 'Wallet', 'Vodafone Cash', 'Insurance']
      .map((pm) => `<option value="${RIS.escapeHtml(pm)}">${RIS.escapeHtml(RIS.paymentMethodLabel(pm))}</option>`).join('');
    const nameList = state.presets.length ? 'visitServiceCatalog' : 'studySuggestions';
    const itemLabel = cfg && cfg.reception && cfg.reception.studyNameLabel
      ? String(cfg.reception.studyNameLabel).replace(' *', '')
      : 'الفحص / الخدمة';
    return `
      <div class="extra-visit-item rounded-lg border border-teal-300/90 bg-white p-3 space-y-2.5" data-extra-item data-item-seq="${no}">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-extrabold text-teal-800 bg-teal-100 border border-teal-300 px-2 py-0.5 rounded-md">عنصر الزيارة <span data-item-no>${no}</span></span>
          <button type="button" data-remove-item class="text-[11px] font-bold text-red-600 hover:text-red-800 hover:underline">✕ حذف هذا العنصر</button>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">النوع / القسم *</label>
            <select data-item-modality class="atelier-input bg-white text-xs py-2 font-bold">${modalityOptions}</select>
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">طريقة السداد</label>
            <select data-item-payment class="atelier-input bg-white text-xs py-2 font-bold">${paymentOptions}</select>
          </div>
        </div>
        <div>
          <label class="block text-[11px] font-semibold text-slate-700 mb-1">${RIS.escapeHtml(itemLabel)} *</label>
          <input type="text" data-item-name list="${nameList}" required placeholder="اكتب الاسم أو اختر من كتالوج التخصص..." class="atelier-input text-xs">
        </div>
        <div class="grid grid-cols-3 gap-2.5">
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">السعر الأصلي (ج.م) *</label>
            <input type="number" data-item-original min="0" step="0.01" placeholder="0" required class="atelier-input font-mono tabular-nums text-xs font-semibold">
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">الخصم (ج.م)</label>
            <input type="number" data-item-discount min="0" step="0.01" placeholder="0" class="atelier-input font-mono tabular-nums text-xs font-semibold text-amber-700">
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">المدفوع (ج.م)</label>
            <input type="number" data-item-paid min="0" step="0.01" placeholder="0" class="atelier-input font-mono tabular-nums text-xs font-semibold">
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">التكلفة بعد الخصم</label>
            <input type="text" data-item-price readonly value="0 ج.م" class="atelier-input font-mono text-xs font-bold text-emerald-700 tabular-nums bg-emerald-50/50 border-emerald-200/80">
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-700 mb-1">المتبقي</label>
            <input type="text" data-item-remaining readonly value="0 ج.م" class="atelier-input font-mono text-xs font-bold text-amber-800 tabular-nums bg-amber-50 border-amber-200">
          </div>
        </div>
      </div>`;
  }

  function recalcExtraItem(card) {
    const original = Math.max(0, Number(card.querySelector('[data-item-original]').value) || 0);
    const discount = Math.max(0, Number(card.querySelector('[data-item-discount]').value) || 0);
    const price = Math.max(0, Math.round((original - discount) * 100) / 100);
    const paidInput = card.querySelector('[data-item-paid]');
    if (paidInput.dataset.manual !== '1') paidInput.value = String(price);
    const paid = Math.max(0, Number(paidInput.value) || 0);
    const remaining = Math.max(0, Math.round((price - paid) * 100) / 100);
    card.querySelector('[data-item-price]').value = RIS.formatCurrency(price);
    card.querySelector('[data-item-remaining]').value = RIS.formatCurrency(remaining);
  }

  function matchPresetFor(modality, name) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    return state.presets.find((p) => p.modality === modality && String(p.study_name || '').trim().toLowerCase() === key) || null;
  }

  function updateVisitServiceCatalog() {
    if (!els.visitServiceCatalog) return;
    const cfg = facilityModeConfigSafe();
    const allowed = new Set((cfg && cfg.modalities) || []);
    const rows = state.presets.filter((p) => !allowed.size || allowed.has(p.modality));
    els.visitServiceCatalog.innerHTML = rows
      .map((p) => `<option value="${RIS.escapeHtml(p.study_name)}">`)
      .join('');
  }

  function addExtraVisitItem(preset) {
    extraItemSeq += 1;
    const holder = document.createElement('div');
    holder.innerHTML = extraItemTemplate(extraItemSeq);
    const card = holder.firstElementChild;
    els.visitItemsContainer.appendChild(card);
    if (preset) {
      card.querySelector('[data-item-modality]').value = preset.modality;
      card.querySelector('[data-item-name]').value = preset.study_name || '';
      card.querySelector('[data-item-original]').value = preset.default_price ?? 0;
    }
    recalcExtraItem(card);
    updateVisitTotals();
    card.querySelector('[data-item-name]').focus();
    return card;
  }

  function renumberExtraItems() {
    els.visitItemsContainer.querySelectorAll('[data-extra-item]').forEach((card, idx) => {
      const noEl = card.querySelector('[data-item-no]');
      if (noEl) noEl.textContent = String(idx + 2);
    });
  }

  function collectExtraVisitItems() {
    return Array.from(els.visitItemsContainer.querySelectorAll('[data-extra-item]')).map((card) => {
      const original = Math.max(0, Number(card.querySelector('[data-item-original]').value) || 0);
      const discount = Math.max(0, Number(card.querySelector('[data-item-discount]').value) || 0);
      const price = Math.max(0, Math.round((original - discount) * 100) / 100);
      const paid = Math.max(0, Number(card.querySelector('[data-item-paid]').value) || 0);
      return {
        modality: card.querySelector('[data-item-modality]').value,
        study_name: card.querySelector('[data-item-name]').value.trim(),
        original_price: original,
        discount_amount: discount,
        price,
        paid_amount: paid,
        remaining_amount: Math.max(0, Math.round((price - paid) * 100) / 100),
        payment_method: card.querySelector('[data-item-payment]').value,
        technician_notes: ''
      };
    });
  }

  // Every extra visit item must state its original price explicitly — a
  // blank field can never be silently saved as a free service (an entered
  // 0 stays valid). Runs before collectExtraVisitItems() on submit.
  function assertExtraVisitItemsValid() {
    const cards = Array.from(els.visitItemsContainer.querySelectorAll('[data-extra-item]'));
    for (let i = 0; i < cards.length; i += 1) {
      const no = i + 2;
      const nameValue = String(cards[i].querySelector('[data-item-name]')?.value || '').trim();
      if (!nameValue) throw new Error(`اسم العنصر رقم ${no} في الزيارة مطلوب.`);
      const rawPrice = String(cards[i].querySelector('[data-item-original]')?.value ?? '').trim();
      if (rawPrice === '') throw new Error(`السعر الأصلي للعنصر رقم ${no} في الزيارة مطلوب (اكتب 0 للخدمة المجانية).`);
      const priceNum = Number(rawPrice);
      if (!Number.isFinite(priceNum) || priceNum < 0) throw new Error(`السعر الأصلي للعنصر رقم ${no} غير صالح.`);
    }
  }

  function updateVisitTotals() {
    if (!els.visitItemsContainer || !els.visitTotalsPrice) return;
    const extra = collectExtraVisitItems();
    const count = 1 + extra.length;
    const original = Math.max(0, Number(els.originalPrice.value) || 0);
    const discount = Math.max(0, Number(els.discountAmount.value) || 0);
    const price = netPrice();
    const paid = els.paidAmount.value === '' ? 0 : Math.max(0, Number(els.paidAmount.value) || 0);
    const remaining = Math.max(0, Math.round((price - paid) * 100) / 100);
    const sum = (key) => Math.round(extra.reduce((acc, it) => acc + (Number(it[key]) || 0), 0) * 100) / 100;
    const r2 = (n) => Math.round(n * 100) / 100;
    const totals = {
      count,
      original_price: r2(original + sum('original_price')),
      discount_amount: r2(discount + sum('discount_amount')),
      price: r2(price + sum('price')),
      paid_amount: r2(paid + sum('paid_amount')),
      remaining_amount: r2(remaining + sum('remaining_amount'))
    };
    els.visitItemsCount.textContent = String(count);
    els.visitTotalsPrice.textContent = RIS.formatCurrency(totals.price);
    els.visitTotalsDiscount.textContent = RIS.formatCurrency(totals.discount_amount);
    els.visitTotalsPaid.textContent = RIS.formatCurrency(totals.paid_amount);
    els.visitTotalsRemaining.textContent = RIS.formatCurrency(totals.remaining_amount);
  }

  els.addVisitItemBtn?.addEventListener('click', () => addExtraVisitItem());

  els.visitItemsContainer?.addEventListener('input', (e) => {
    const card = e.target.closest('[data-extra-item]');
    if (!card) return;
    if (e.target.matches('[data-item-paid]')) e.target.dataset.manual = '1';
    recalcExtraItem(card);
    updateVisitTotals();
  });

  els.visitItemsContainer?.addEventListener('change', (e) => {
    const card = e.target.closest('[data-extra-item]');
    if (!card) return;
    if (e.target.matches('[data-item-name]')) {
      const preset = matchPresetFor(card.querySelector('[data-item-modality]').value, e.target.value);
      const orig = card.querySelector('[data-item-original]');
      if (preset && (!orig.value || Number(orig.value) === 0)) {
        orig.value = preset.default_price ?? 0;
        card.querySelector('[data-item-paid]').dataset.manual = '0';
      }
      recalcExtraItem(card);
      updateVisitTotals();
    }
  });

  els.visitItemsContainer?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-item]');
    if (!removeBtn) return;
    const card = removeBtn.closest('[data-extra-item]');
    if (card) card.remove();
    renumberExtraItems();
    updateVisitTotals();
  });

  // ─── Returning Patient Selection & Smart Duplicate Detection ────────────

  function hideDuplicateAlert() {
    state.duplicateMatches = [];
    els.duplicatePatientAlert.classList.add('hidden');
    els.duplicatePatientList.innerHTML = '';
  }

  function selectExistingPatient(patient) {
    els.selectedPatientId.value = patient.id;
    els.fullName.value = patient.full_name || '';
    if (els.patientEnglishName) {
      els.patientEnglishName.value = patient.english_name || '';
      els.patientEnglishName.dataset.manual = patient.english_name ? '1' : '0';
    }
    els.age.value = patient.age ?? '';
    els.gender.value = patient.gender || 'ذكر';
    els.phone.value = patient.phone || '';
    els.referringDoctor.value = patient.referring_doctor || '';
    loadReferringDoctorSuggestions().then(syncReferringDoctorPhone);

    els.fullName.readOnly = true;
    els.selectedPatientBannerName.textContent = patient.full_name;
    els.selectedPatientBannerCode.textContent = `ID ${patient.patient_code}`;
    els.selectedPatientBanner.classList.remove('hidden');
    hideDuplicateAlert();
    els.caseIdLookupResults.classList.add('hidden');
    els.studyName.focus();
    RIS.showToast(`تم ربط النموذج بملف ${patient.full_name} (رقم الملف ${patient.patient_code})`, 'info');
  }

  function clearSelectedPatient() {
    els.selectedPatientId.value = '';
    els.fullName.readOnly = false;
    els.selectedPatientBanner.classList.add('hidden');
    hideDuplicateAlert();
  }

  function syncRegistrationDebtorUI() {
    const debtorEl = document.getElementById('debtor_type');
    const entityWrap = document.getElementById('contractedEntitySelectWrap');
    const entityHint = document.getElementById('contractedEntityHint');
    const entitySel = document.getElementById('contracted_entity_id');
    if (!debtorEl) return;
    const isEntity = debtorEl.value === 'entity';
    entityWrap?.classList.toggle('hidden', !isEntity);
    entityHint?.classList.toggle('hidden', !isEntity);
    if (entitySel) entitySel.required = isEntity;
    if (isEntity && els.paidAmount.dataset.manual !== '1') {
      els.paidAmount.value = '0';
      updateFinancialDisplay();
    }
  }

  document.getElementById('debtor_type')?.addEventListener('change', syncRegistrationDebtorUI);

  function resetFormCompletely() {
    clearSelectedPatient();
    els.studyForm.reset();
    if (els.patientEnglishName) {
      els.patientEnglishName.value = '';
      els.patientEnglishName.dataset.manual = '0';
    }
    const presetHidden = document.getElementById('selected_preset_id');
    if (presetHidden) presetHidden.value = '';
    const defaultMod = RIS.facilityMode?.getModeConfig?.()?.modalities?.[0] || 'X-Ray';
    setSelectedModality(defaultMod);
    setSelectedPaymentMethod('Cash');
    els.paidAmount.dataset.manual = '0';
    if (els.visitItemsContainer) els.visitItemsContainer.innerHTML = '';
    syncRegistrationDebtorUI();
    updateFinancialDisplay();
  }

  els.clearSelectedPatientBtn?.addEventListener('click', resetFormCompletely);
  els.resetFormBtn?.addEventListener('click', resetFormCompletely);
  els.dismissDuplicateAlertBtn?.addEventListener('click', hideDuplicateAlert);

  function renderDuplicateMatches(matches) {
    state.duplicateMatches = Array.isArray(matches) ? matches : [];
    if (!state.duplicateMatches.length || els.selectedPatientId.value) {
      hideDuplicateAlert();
      return;
    }

    els.duplicatePatientList.innerHTML = state.duplicateMatches.slice(0, 3).map((m) => {
      const debt = Number(m.outstanding_debt) || 0;
      const physioCount = Number(m.active_physio_packages) || 0;
      const physioRem = Number(m.active_physio_remaining_sessions) || 0;
      return `
      <div class="bg-white border border-amber-200/90 rounded-lg p-2.5 space-y-2">
        <div class="text-amber-950 leading-relaxed">
          هذا المريض مسجل مسبقاً برقم ملف
          <strong class="font-mono text-sm text-[#0B1F3A] mx-0.5">${RIS.escapeHtml(m.patient_code)}</strong>
          — <strong>${RIS.escapeHtml(m.full_name)}</strong>
          ${m.phone ? `<span class="font-mono text-slate-600 mx-1">(${RIS.escapeHtml(m.phone)})</span>` : ''}
          <span class="text-teal-700 font-bold">· ${m.studies_count || 0} زيارة سابقة</span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
          ${m.last_study_name ? `<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">آخر فحص: ${RIS.escapeHtml(m.last_study_name)}${m.last_visit ? ` (${RIS.escapeHtml(RIS.formatDateEn(m.last_visit))})` : ''}</span>` : ''}
          ${debt > 0 ? `<span class="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-bold">مديونية متبقية: ${RIS.escapeHtml(RIS.formatCurrency(debt))}</span>` : ''}
          ${physioCount > 0 ? `<span class="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold">باقة علاج طبيعي نشطة (متبقي ${physioRem} جلسة)</span>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" data-dup-attach="${m.id}" class="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold transition-colors">
            استيراد بيانات المريض بضغطة واحدة (${RIS.escapeHtml(m.patient_code)})
          </button>
          <button type="button" data-dup-open="${m.id}" class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold transition-colors">
            فتح الملف السابق
          </button>
        </div>
      </div>
    `;
    }).join('');
    els.duplicatePatientAlert.classList.remove('hidden');
  }

  function scheduleDuplicateCheck() {
    if (els.selectedPatientId.value) {
      hideDuplicateAlert();
      return;
    }
    clearTimeout(state.duplicateCheckDebounce);
    const phoneVal = els.phone.value.trim();
    const nameVal = els.fullName.value.trim();
    const digits = phoneVal.replace(/\D+/g, '');
    if (digits.length < 6 && nameVal.length < 3) {
      hideDuplicateAlert();
      return;
    }
    state.duplicateCheckDebounce = setTimeout(async () => {
      if (els.selectedPatientId.value) return;
      try {
        const res = await RIS.checkDuplicatePatient({ phone: phoneVal, name: nameVal });
        renderDuplicateMatches(res.matches || []);
      } catch (_) {}
    }, 230);
  }

  els.fullName?.addEventListener('input', scheduleDuplicateCheck);
  els.phone?.addEventListener('input', scheduleDuplicateCheck);

  // Instant Arabic-to-English preview (250ms debounce) unless manually edited
  let transliterateDebounce = null;
  els.patientEnglishName?.addEventListener('input', () => {
    if (els.patientEnglishName) {
      els.patientEnglishName.dataset.manual = els.patientEnglishName.value.trim() ? '1' : '0';
    }
  });
  els.fullName?.addEventListener('input', () => {
    if (!els.patientEnglishName || els.patientEnglishName.dataset.manual === '1') return;
    clearTimeout(transliterateDebounce);
    const val = els.fullName.value.trim();
    if (!val) {
      els.patientEnglishName.value = '';
      return;
    }
    transliterateDebounce = setTimeout(async () => {
      if (!els.patientEnglishName || els.patientEnglishName.dataset.manual === '1') return;
      try {
        const res = await RIS.apiFetch(`/api/patients/transliterate?name=${encodeURIComponent(val)}`);
        if (els.patientEnglishName && els.patientEnglishName.dataset.manual !== '1') {
          els.patientEnglishName.value = res.english_name || '';
        }
      } catch (_) {}
    }, 250);
  });

  els.duplicatePatientList?.addEventListener('click', async (e) => {
    const attachBtn = e.target.closest('button[data-dup-attach]');
    if (attachBtn) {
      const pat = state.duplicateMatches.find((m) => String(m.id) === String(attachBtn.dataset.dupAttach));
      if (pat) selectExistingPatient(pat);
      return;
    }
    const openBtn = e.target.closest('button[data-dup-open]');
    if (openBtn) {
      const pat = state.duplicateMatches.find((m) => String(m.id) === String(openBtn.dataset.dupOpen));
      if (pat) {
        selectExistingPatient(pat);
        await openCaseByPatientId(pat.id);
      }
    }
  });

  document.addEventListener('click', (e) => {
    if (!els.caseIdLookupResults.contains(e.target) && e.target !== els.caseIdLookupInput) {
      els.caseIdLookupResults.classList.add('hidden');
    }
  });

  // ─── Admin-Configurable Quick Exam Presets (1-Click Registration) ───────

  function renderQuickPresets() {
    if (!state.presets.length) {
      els.quickPresetsContainer.innerHTML = `<span class="text-[11px] text-slate-400">لا توجد فورمات سريعة — يمكنك إضافتها من لوحة الإدارة</span>`;
      return;
    }
    els.quickPresetsContainer.innerHTML = state.presets.map((p) => `
      <button
        type="button"
        data-preset-id="${p.id}"
        title="${RIS.escapeHtml(p.study_name)} · ${RIS.escapeHtml(RIS.formatCurrency(p.default_price))}"
        class="quick-preset-btn px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-400 text-right transition-colors flex items-center gap-1.5 text-xs"
      >
        <span class="font-mono text-[10px] font-bold text-teal-700">${RIS.escapeHtml(p.modality)}</span>
        <span class="font-semibold text-[#0B1F3A]">${RIS.escapeHtml(p.preset_name)}</span>
        <span class="font-mono text-[10px] text-slate-500 tabular-nums">${RIS.escapeHtml(p.default_price)} ج</span>
      </button>
    `).join('');
  }

  async function loadQuickPresets(silent = true) {
    try {
      const rows = await RIS.apiFetch('/api/presets');
      state.presets = Array.isArray(rows) ? rows : [];
      renderQuickPresets();
      updateVisitServiceCatalog();
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  els.quickPresetsContainer?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-preset-id]');
    if (!btn) return;
    const preset = state.presets.find((p) => String(p.id) === String(btn.dataset.presetId));
    if (!preset) return;

    setSelectedModality(preset.modality);
    const presetHidden = document.getElementById('selected_preset_id');
    if (presetHidden) presetHidden.value = String(preset.id);
    els.studyName.value = preset.study_name || '';
    els.originalPrice.value = preset.default_price ?? 0;
    els.discountAmount.value = '';
    if (els.paidAmount.dataset.manual !== '1') {
      els.paidAmount.value = preset.default_price ?? 0;
    }
    if (preset.default_notes) {
      els.technicianNotes.value = preset.default_notes;
    }
    updateFinancialDisplay();

    els.quickPresetsContainer.querySelectorAll('.quick-preset-btn').forEach((b) => {
      b.classList.toggle('bg-teal-50', b === btn);
      b.classList.toggle('border-teal-500', b === btn);
    });

    if (!els.fullName.value.trim()) {
      els.fullName.focus();
    } else {
      els.submitStudyBtn.focus();
    }
    RIS.showToast(`تم تطبيق الفورم السريع: ${preset.preset_name} (${RIS.formatCurrency(preset.default_price)})`, 'info', 2200);
  });

  els.studyName?.addEventListener('input', () => {
    const presetHidden = document.getElementById('selected_preset_id');
    if (presetHidden) presetHidden.value = '';
  });

  // Ctrl+Enter rapid submit on registration form
  els.studyForm?.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      els.studyForm.requestSubmit();
    }
  });

  // ─── Unified Global Instant Search (Case ID · Phone · Name) ─────────────

  const globalSearchCache = new Map();

  function renderGlobalSearchMatches(matches) {
    globalSearchCache.clear();
    if (!matches.length) {
      els.caseIdLookupResults.innerHTML = `<div class="p-4 text-xs text-slate-500 text-center">لا توجد حالة مطابقة — يمكنك تسجيل المريض الجديد في الاستمارة أدناه</div>`;
      els.caseIdLookupResults.classList.remove('hidden');
      return;
    }
    matches.forEach((p) => globalSearchCache.set(String(p.id), p));
    els.caseIdLookupResults.innerHTML = matches.map((p) => `
      <div class="px-4 py-3 hover:bg-teal-50/50 transition-colors flex flex-wrap items-center justify-between gap-3">
        <button type="button" data-case-patient-id="${p.id}" class="text-right flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <span class="font-mono text-sm font-extrabold text-teal-800">ID ${RIS.escapeHtml(p.patient_code)}</span>
            <span class="text-slate-300">·</span>
            <span class="text-sm font-bold text-[#0B1F3A] truncate">${RIS.escapeHtml(p.full_name)}</span>
          </div>
          <div class="text-xs text-slate-500 mt-0.5 tabular-nums">
            ${p.phone ? `<span class="font-mono">${RIS.escapeHtml(p.phone)}</span> · ` : ''}
            <span>${RIS.escapeHtml(p.age ?? '—')} سنة (${RIS.escapeHtml(p.gender || '—')})</span>
            <span class="mx-1">·</span>
            <span class="font-semibold text-teal-700">${p.study_count ?? p.studies_count ?? 0} فحص</span>
          </div>
        </button>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-case-patient-id="${p.id}" class="btn-atelier-sapphire px-3 py-1.5 text-[11px] font-bold">فتح الملف</button>
          <button type="button" data-case-book-id="${p.id}" class="px-2.5 py-1.5 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg">+ فحص جديد</button>
        </div>
      </div>
    `).join('');
    els.caseIdLookupResults.classList.remove('hidden');
  }

  async function openDossierFromResponse(dossier) {
    if (!dossier || !dossier.patient) return;
    const studies = Array.isArray(dossier.studies) ? dossier.studies : [];
    studies.forEach((s) => state.studiesMap.set(String(s.id), s));

    if (!studies.length) {
      selectExistingPatient(dossier.patient);
      RIS.showToast(`ملف الحالة ${dossier.patient.patient_code} (${dossier.patient.full_name}) جاهز لتسجيل أول فحص`, 'info', 4000);
      return;
    }

    const targetId = dossier.matched_study_id || studies[0].id;
    const targetStudy = studies.find((s) => String(s.id) === String(targetId)) || studies[0];
    await openStudyFolderModal(targetStudy, dossier);
  }

  async function openCaseByPatientId(patientId) {
    try {
      const dossier = await RIS.getPatientHistory(patientId);
      els.caseIdLookupResults.classList.add('hidden');
      els.caseIdLookupInput.value = '';
      await openDossierFromResponse(dossier);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  }

  // Live autocomplete while typing Case ID / Phone / Name
  els.caseIdLookupInput?.addEventListener('input', () => {
    const q = els.caseIdLookupInput.value.trim();
    clearTimeout(state.globalSearchDebounce);
    if (q.length < 2) {
      els.caseIdLookupResults.classList.add('hidden');
      return;
    }
    state.globalSearchDebounce = setTimeout(async () => {
      try {
        const patients = await RIS.apiFetch(`/api/patients?q=${encodeURIComponent(q)}`);
        if (els.caseIdLookupInput.value.trim() !== q) return;
        renderGlobalSearchMatches(Array.isArray(patients) ? patients.slice(0, 8) : []);
      } catch (_) {}
    }, 200);
  });

  els.caseIdLookupForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = els.caseIdLookupInput.value.trim();
    if (!q) {
      RIS.showToast('أدخل رقم الملف (Case ID) أو رقم الهاتف أو اسم المريض أولاً', 'warning');
      els.caseIdLookupInput.focus();
      return;
    }
    clearTimeout(state.globalSearchDebounce);
    els.caseIdLookupBtn.disabled = true;
    els.caseIdLookupBtn.textContent = 'جاري البحث...';
    try {
      const res = await RIS.lookupCaseById(q);
      if (res.multiple && Array.isArray(res.matches)) {
        renderGlobalSearchMatches(res.matches);
      } else {
        els.caseIdLookupResults.classList.add('hidden');
        els.caseIdLookupInput.value = '';
        await openDossierFromResponse(res);
      }
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.caseIdLookupBtn.disabled = false;
      els.caseIdLookupBtn.textContent = 'فتح ملف الحالة';
    }
  });

  els.caseIdLookupResults?.addEventListener('click', (e) => {
    const bookBtn = e.target.closest('button[data-case-book-id]');
    if (bookBtn) {
      const pat = globalSearchCache.get(String(bookBtn.dataset.caseBookId));
      if (pat) {
        els.caseIdLookupInput.value = '';
        selectExistingPatient(pat);
        els.studyForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    const item = e.target.closest('button[data-case-patient-id]');
    if (!item) return;
    openCaseByPatientId(item.dataset.casePatientId);
  });

  // ─── Load Stats & Studies ───────────────────────────────────────────────

  async function loadStats(silent = true) {
    try {
      const stats = await RIS.apiFetch('/api/stats?period=today');
      els.kpiCollected.textContent = RIS.formatCurrency(stats.total_collection ?? stats.collected_amount);
      els.kpiTotalRevenue.textContent = `بعد خصم المستردات`;
      els.kpiExpenses.textContent = RIS.formatCurrency(stats.total_expenses || 0);
      els.kpiExpensesCount.textContent = `${stats.expenses_count || 0} مصروف اليوم`;
      els.kpiNetCash.textContent = RIS.formatCurrency(stats.net_cash ?? 0);
      const netCash = Number(stats.net_cash || 0);
      els.kpiNetCashNote.textContent = netCash >= 0 ? 'تحصيل − مصروفات' : 'خزينة تحت الصفر';
      els.kpiAwaitingReport.textContent = (stats.by_status.ready_for_review || 0) + (stats.by_status.in_progress || 0);
      const openCount = Number(stats.open_debts_count) || 0;
      const openSum = (Number(stats.patient_debts_total) || 0) + (Number(stats.entity_claims_total) || 0);
      const cntBadge = document.getElementById('receptionDebtsCountBadge');
      const sumBadge = document.getElementById('recNavOpenDebtsTotal');
      if (cntBadge) cntBadge.textContent = String(openCount);
      if (sumBadge) sumBadge.textContent = RIS.formatCurrency(openSum);
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'warning');
    }
  }

  async function loadStudies(silent = false) {
    try {
      const params = new URLSearchParams();
      if (state.dateFilter === 'today') params.set('date', 'today');
      if (state.modalityFilter) params.set('modality', state.modalityFilter);
      if (state.statusFilter) params.set('status', state.statusFilter);
      if (state.searchQuery) params.set('q', state.searchQuery);

      const rows = await RIS.apiFetch(`/api/studies?${params.toString()}`);
      const previous = state.studiesMap;
      state.studies = rows;
      state.studiesMap = new Map(rows.map((r) => [String(r.id), r]));
      renderStudiesTable(rows);
      const opened = state.studiesMap.get(String(state.activeFolderStudyId));
      const beforeOpened = previous.get(String(state.activeFolderStudyId));
      const readyPdfRef = (s) => (s && (s.comprehensive_pdf_url || s.approved_pdf_url)) || null;
      if (opened && (opened.status !== beforeOpened?.status || readyPdfRef(opened) !== readyPdfRef(beforeOpened))) {
        syncFolderModalHeader(opened);
      }
      for (const study of rows) {
        const before = previous.get(String(study.id));
        if (before && readyPdfRef(study) && readyPdfRef(study) !== readyPdfRef(before)) {
          showReportApprovedAlert(study);
        }
      }
      const nowTime = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      els.lastRefreshLabel.textContent = `آخر مزامنة: ${nowTime}`;
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  function renderStudiesTable(rows = state.studies) {
    const delayedCount = Array.isArray(rows)
      ? rows.filter((r) => typeof RIS.getStudyWaitMinutes === 'function' && RIS.getStudyWaitMinutes(r) >= 30).length
      : 0;
    if (els.lastRefreshLabel) {
      let delayPill = document.getElementById('receptionDelayCounter');
      if (delayedCount > 0) {
        if (!delayPill) {
          delayPill = document.createElement('span');
          delayPill.id = 'receptionDelayCounter';
          els.lastRefreshLabel.parentNode?.insertBefore(delayPill, els.lastRefreshLabel);
        }
        delayPill.className = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300 animate-pulse';
        delayPill.textContent = `⏱ حالات متأخرة: ${delayedCount}`;
      } else if (delayPill) {
        delayPill.remove();
      }
    }

    if (!Array.isArray(rows) || !rows.length) {
      els.studiesTableBody.innerHTML = `
        <tr>
          <td colspan="6" class="py-14 text-center">
            <div class="text-sm font-semibold text-slate-600">لا توجد حالات مسجلة في هذا العرض حتى الآن</div>
            <div class="text-xs text-slate-400 mt-1">ابدأ بتسجيل أول حالة من استمارة الاستقبال لإصدار رقم الفحص والإيصال</div>
          </td>
        </tr>
      `;
      return;
    }

    const totalToday = rows.length;
    els.studiesTableBody.innerHTML = rows.map((s, idx) => {
      const st = RIS.statusMeta(s.status);
      const queueNo = totalToday - idx;
      const remaining = Number(s.effective_remaining_amount ?? s.remaining_amount) || 0;
      const isCompleted = s.status === 'completed';
      const imgCount = Number(s.image_count) || 0;
      const totalPatientExams = Number(s.patient_study_count) || 1;
      const vocab = RIS.getFacilityVocabulary();
      const isSent = s.status === 'in_review';
      const isCancelledOrRescheduled = s.status === 'cancelled' || s.status === 'rescheduled';
      const pendingApprovals = Number(s.pending_approvals_count) || 0;
      const receiptPrinted = Number(s.receipt_printed_count) > 0;

      let primaryActionHtml = '';
      if (isCompleted) {
        primaryActionHtml = `<button type="button" data-action="report" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shadow-sm">طباعة التقرير</button>`;
      } else if (isSent) {
        primaryActionHtml = `<button type="button" data-action="folder" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200/80 rounded-lg transition-colors whitespace-nowrap" title="فتح ملف الحالة والصور والمرفقات">مراجعة / صور</button>`;
      } else if (!isCancelledOrRescheduled) {
        primaryActionHtml = `<button type="button" data-action="send-doctor" data-id="${s.id}" class="px-2.5 py-1.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors whitespace-nowrap shadow-sm">${RIS.escapeHtml(vocab.sendButtonLabel || 'إرسال للطبيب')}</button>`;
      }

      const receiptBtnClass = receiptPrinted
        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200/80';
      const receiptTitle = receiptPrinted
        ? `طباعة الإيصال (طُبع ${Number(s.receipt_printed_count)} مرة)`
        : 'طباعة الإيصال';
      const waTitle = s.whatsapp_sent_at
        ? `مشاركة عبر واتساب (آخر محادثة: ${formatWaSentTime(s.whatsapp_sent_at)})`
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
              <span class="text-[11px] font-mono ${imgCount > 0 ? 'text-indigo-700 font-bold' : 'text-slate-400'} tabular-nums">${imgCount} صور</span>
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
              ? `<button type="button" data-action="start" data-id="${s.id}" class="text-[11px] text-slate-500 hover:text-teal-800 underline mt-1 block">دخول للجهاز</button>`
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
    }).join('');
  }

  function buildStudyRowMenuHtml(s, queueNo) {
    const imgCount = Number(s.images_count) || 0;
    const isSent = s.status === 'in_review';
    const isPacsAllowed = !window.RISFacilityMode || window.RISFacilityMode.isPacsAllowed();
    const vocab = RIS.getFacilityVocabulary();
    return `
      <div class="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">الملف والمتابعة</div>
      <button type="button" data-action="folder" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>السجل الطبي للمريض</span>
        <span class="text-[10px] text-slate-400">ملف</span>
      </button>
      <button type="button" data-action="folder" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>إدارة الصور / المرفقات</span>
        <span class="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-600 tabular-nums">${imgCount}</span>
      </button>
      <button type="button" data-action="request-edit" data-id="${s.id}" class="w-full text-right px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2">
        <span>تعديل بيانات الفحص</span>
      </button>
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

  // ─── Active Doctors Loader & Direct Send-to-Specialist Workflow ─────────

  async function loadActiveDoctors(silent = true) {
    try {
      const rows = await RIS.apiFetch('/api/doctors');
      state.activeDoctors = Array.isArray(rows) ? rows : [];
      const provSelect = document.getElementById('performing_provider_id');
      if (provSelect) {
        const currentVal = provSelect.value;
        const firstOpt = provSelect.querySelector('option[value=""]');
        const emptyLabel = firstOpt ? firstOpt.textContent : '— قائمة الانتظار العامة —';
        provSelect.innerHTML = `<option value="">${RIS.escapeHtml(emptyLabel)}</option>` +
          state.activeDoctors.map((d) => `<option value="${d.id}">${RIS.escapeHtml(d.full_name)}</option>`).join('');
        if (currentVal && state.activeDoctors.some((d) => String(d.id) === String(currentVal))) {
          provSelect.value = currentVal;
        }
        if (RIS.facilityMode && typeof RIS.facilityMode.updatePerformingProviderFieldUI === 'function') {
          RIS.facilityMode.updatePerformingProviderFieldUI(document, RIS.getCenterSettings(), els.modality.value);
        }
      }
    } catch (err) {
      if (!silent && !(err && err.isNavigationAbort)) {
        RIS.showToast(err.message || 'تعذر تحميل قائمة الأطباء', 'warning');
      }
    }
  }

  function pickSpecialistFromModal(study, doctors) {
    return new Promise((resolve) => {
      const existing = document.getElementById('risSpecialistPickerModal');
      if (existing) existing.remove();

      const vocab = RIS.getFacilityVocabulary();
      const overlay = document.createElement('div');
      overlay.id = 'risSpecialistPickerModal';
      overlay.className = 'fixed inset-0 z-[55] bg-[#071426]/65 backdrop-blur-sm flex items-center justify-center p-4';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');

      const listHtml = doctors.map((doc) => {
        const isCurrent = Number(study.assigned_doctor_id) === Number(doc.id);
        return `
          <button
            type="button"
            data-pick-doc-id="${doc.id}"
            class="w-full text-right px-4 py-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${isCurrent ? 'border-indigo-500 bg-indigo-50/70' : 'border-slate-200 bg-white hover:border-indigo-400 hover:bg-indigo-50/35'}"
          >
            <div class="min-w-0">
              <div class="text-sm font-bold text-[#0B1F3A] truncate">${RIS.escapeHtml(doc.full_name)}</div>
              <div class="text-[11px] font-mono text-slate-500 mt-0.5" dir="ltr">@${RIS.escapeHtml(doc.username)}</div>
            </div>
            <span class="text-xs font-bold text-indigo-700 shrink-0">${isCurrent ? 'المُعيّن حالياً' : 'إرسال الآن'}</span>
          </button>
        `;
      }).join('');

      overlay.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden" dir="rtl">
          <div class="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h3 class="font-display text-base font-extrabold text-white truncate">${RIS.escapeHtml(vocab.specialistPickerTitle)}</h3>
              <div class="text-xs text-slate-300 mt-0.5 truncate">${RIS.escapeHtml(study.full_name)} · ${RIS.escapeHtml(study.study_name)}</div>
            </div>
            <button type="button" data-pick-close class="px-2.5 py-1 text-xs font-bold bg-white/10 hover:bg-white/20 text-white rounded-lg">إلغاء</button>
          </div>
          <div class="p-4 space-y-2.5 bg-[#f7f9fc] max-h-80 overflow-y-auto ris-scroll">
            ${listHtml}
          </div>
        </div>
      `;

      const done = (val) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (ev) => {
        if (ev.key === 'Escape') done(null);
      };
      document.addEventListener('keydown', onKey);

      overlay.querySelector('[data-pick-close]')?.addEventListener('click', () => done(null));
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) done(null);
        const pickBtn = e.target.closest('button[data-pick-doc-id]');
        if (pickBtn) done(Number(pickBtn.dataset.pickDocId));
      });
      document.body.appendChild(overlay);
    });
  }

  async function handleSendToDoctor(study, triggerBtn = null) {
    if (!study || !study.id) return;
    if (!state.activeDoctors.length) {
      await loadActiveDoctors(true);
    }

    let assignedDoctorId = null;
    if (state.activeDoctors.length > 1) {
      assignedDoctorId = await pickSpecialistFromModal(study, state.activeDoctors);
      if (!assignedDoctorId) return; // User cancelled picker
    } else if (state.activeDoctors.length === 1) {
      assignedDoctorId = state.activeDoctors[0].id;
    }

    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const updated = await RIS.apiFetch(`/api/studies/${study.id}/send-to-doctor`, {
        method: 'POST',
        body: assignedDoctorId ? { assigned_doctor_id: assignedDoctorId } : {}
      });
      state.studiesMap.set(String(updated.id), updated);
      if (String(state.activeFolderStudyId) === String(updated.id)) {
        syncFolderModalHeader(updated);
      }
      RIS.showToast(updated.message || 'تم إرسال الحالة للمراجعة بنجاح', 'success', 4000);
      await Promise.all([loadStudies(true), loadStats()]);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر إرسال الحالة', 'error');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  function openWhatsAppForStudy(study) {
    if (!study) return;
    void RIS.openApprovedRecipientModal(study, { onRecorded: () => loadStudies(true) });
  }

  // ─── Table Event Delegation ─────────────────────────────────────────────

  async function handleStudyRowAction(action, study, btn) {
    if (!study) return;
    if (action === 'open-row-menu') {
      if (typeof RIS.openFloatingDropdown === 'function') {
        RIS.openFloatingDropdown(
          btn,
          buildStudyRowMenuHtml(study, btn?.dataset?.queue),
          (menuAction, menuBtn) => {
            void handleStudyRowAction(menuAction, study, menuBtn);
          }
        );
      }
      return;
    }

    if (typeof RIS.closeFloatingDropdown === 'function') {
      RIS.closeFloatingDropdown();
    }

    if (action === 'folder') {
      openStudyFolderModal(study);
    } else if (action === 'request-change' || action === 'request-edit') {
      openRequestChangeModal(study, 'edit');
    } else if (action === 'request-reschedule') {
      openRequestChangeModal(study, 'reschedule');
    } else if (action === 'request-cancel') {
      openRequestChangeModal(study, 'cancel');
    } else if (action === 'send-doctor') {
      await handleSendToDoctor(study, btn);
    } else if (action === 'whatsapp') {
      openWhatsAppForStudy(study);
    } else if (action === 'wa-referring') {
      openReferringDoctorWaModal(study);
    } else if (action === 'receipt') {
      // Job Order covers the whole visit: load every item of the visit so
      // the receipt table lists them all (single-item visits skip the call).
      // If that load fails we never print a partial receipt — show the
      // error and let reception retry the button.
      let receiptStudy = study;
      // Authoritative visit details are needed for every grouped visit
      // AND for a surviving non-anchor item (visit_id ≠ id): after the
      // anchor is cancelled/deleted its own row alone would print the
      // wrong Visit/Order accession and miss the surviving siblings.
      const needsVisitDetails = Number(study.visit_study_count) > 1
        || (study.visit_id && Number(study.visit_id) !== Number(study.id));
      if (needsVisitDetails) {
        try {
          receiptStudy = await RIS.apiFetch(`/api/studies/${encodeURIComponent(study.id)}`);
        } catch (err) {
          RIS.showToast((err && err.message) || 'تعذر تحميل عناصر الزيارة؛ لم تتم طباعة الإيصال. حاول مرة أخرى.', 'error');
          return;
        }
        if (!receiptStudy || !Array.isArray(receiptStudy.visit_items) || !receiptStudy.visit_items.length) {
          RIS.showToast('بيانات الزيارة غير مكتملة؛ لم تتم طباعة الإيصال. حاول مرة أخرى.', 'error');
          return;
        }
      }
      RIS.previewThermalReceipt(receiptStudy, btn?.dataset?.queue);
    } else if (action === 'report') {
      guardUnpaidStudyDelivery(study, () => {
        if (study.status === 'completed' && study.comprehensive_pdf_url) RIS.openApprovedPrint(study);
        else RIS.previewA4Report(study);
      });
    } else if (action === 'start') {
      try {
        await RIS.apiFetch(`/api/studies/${study.id}/status`, {
          method: 'PUT',
          body: { status: 'in_progress' }
        });
        RIS.showToast('تم تحويل الحالة إلى قيد الفحص على الجهاز', 'success');
        await Promise.all([loadStudies(true), loadStats()]);
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
    } else if (action === 'pay') {
      openPaymentModal(study);
    } else if (action === 'collect-installment') {
      openStudyOrPackageCollectModal(study);
    } else if (action === 'delete') {
      const confirmed = await RIS.showConfirmModal({
        title: 'حذف الفحص',
        message: `هل أنت متأكد من حذف فحص "${study.study_name}" للمريض "${study.full_name}" مع جميع صوره المرفوعة؟ لا يمكن التراجع عن هذا الإجراء.`,
        confirmLabel: 'حذف نهائي',
        dangerous: true
      });
      if (!confirmed) return;
      const doDelete = async (pin) => {
        await RIS.apiFetch(`/api/studies/${study.id}`, {
          method: 'DELETE',
          body: { manager_pin: pin, reason: 'حذف فحص' }
        });
        if (String(state.activeFolderStudyId) === String(study.id)) {
          closeStudyFolderModal();
        }
        RIS.showToast('تم حذف الفحص ومجلده بنجاح', 'success');
        await Promise.all([loadStudies(true), loadStats()]);
      };
      try {
        await doDelete();
      } catch (err) {
        if (err && (err.status === 403 || /MANAGER_PIN/i.test(err.message || ''))) {
          openManagerPinPrompt('حذف الفحص إجراء محجوز للمدیر. أدخل رمز المدير للمتابعة.', doDelete);
        } else {
          RIS.showToast(err.message, 'error');
        }
      }
    }
  }

  els.studiesTableBody?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const study = state.studiesMap.get(btn.dataset.id);
    if (!study) return;
    await handleStudyRowAction(action, study, btn);
  });

  // ─── Payment Settlement Modal ───────────────────────────────────────────

  let paymentSnapshot = null;
  function openPaymentModal(study) {
    paymentSnapshot = { paid_amount: Number(study.paid_amount), price: Number(study.price) };
    els.payModalStudyId.value = study.id;
    els.paymentModalSubtitle.textContent = `${study.full_name} · ${study.accession_number} · ${study.study_name}`;
    els.payModalPrice.textContent = RIS.formatCurrency(study.price);
    els.payModalRemaining.textContent = RIS.formatCurrency(study.remaining_amount);
    els.payModalPaid.value = study.price;
    els.payModalMethod.value = study.payment_method || 'Cash';
    els.paymentModal.classList.remove('hidden');
  }

  function closePaymentModal() {
    els.paymentModal.classList.add('hidden');
  }

  els.closePaymentModalBtn?.addEventListener('click', closePaymentModal);
  els.paymentModal?.addEventListener('click', (e) => {
    if (e.target === els.paymentModal) closePaymentModal();
  });

  els.paymentUpdateForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = els.payModalStudyId.value;
    if (!paymentSnapshot) return;
    const body = { paid_amount: Number(els.payModalPaid.value), payment_method: els.payModalMethod.value,
      expected_paid_amount: paymentSnapshot.paid_amount, expected_price: paymentSnapshot.price,
      reason: 'تحديث بيانات السداد' };
    const updatePayment = async (pin) => {
      await RIS.apiFetch(`/api/studies/${id}/edit-details`, {
        method: 'PUT', body: { ...body, ...(pin ? { manager_pin: pin } : {}) }
      });
      closePaymentModal();
      RIS.showToast('تم تحديث بيانات السداد بنجاح', 'success');
      await Promise.all([loadStudies(true), loadStats()]);
    };
    try {
      const user = await RIS.getCurrentUser();
      if (user?.role === 'admin') await updatePayment();
      else openManagerPinPrompt('تحديث السداد يتطلب رمز المدير.', updatePayment);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Edit / Cancel / Reschedule Request Modal (Zero-Trust) ─────────────

  function setRequestChangeType(type) {
    els.rcRequestType.value = type;
    document.querySelectorAll('#rcTypeSelector .rc-type-btn').forEach((btn) => {
      const active = btn.dataset.rcType === type;
      btn.classList.toggle('border-teal-500', active && type !== 'cancel');
      btn.classList.toggle('border-red-500', active && type === 'cancel');
      btn.classList.toggle('border-slate-200', !active);
      btn.classList.toggle('bg-teal-50', active && type !== 'cancel');
      btn.classList.toggle('bg-red-50', active && type === 'cancel');
    });
    els.rcEditFields.classList.toggle('hidden', type !== 'edit');
    els.rcRescheduleFields.classList.toggle('hidden', type !== 'reschedule');
    els.rcCancelFields.classList.toggle('hidden', type !== 'cancel');
  }

  function openRequestChangeModal(study, defaultType = 'edit') {
    state.requestChangeSnapshot = { id: String(study.id), paid: Number(study.paid_amount), price: Number(study.price) };
    const safeType = ['edit', 'reschedule', 'cancel'].includes(defaultType) ? defaultType : 'edit';
    els.rcStudyId.value = study.id;
    els.rcRequestType.value = safeType;
    els.rcReason.value = '';
    els.rcManagerPin.value = '';
    els.rcScheduledDate.value = '';
    els.rcRefundAmount.value = '0';
    els.rcRefundMethod.value = study.payment_method || 'Cash';
    els.requestChangeSubtitle.textContent = `${study.full_name} · ${study.accession_number} · ${study.study_name}`;
    if (study.patient_id || study.full_name !== undefined) {
      els.rcFullName.value = study.full_name || '';
      els.rcAge.value = study.age ?? '';
      els.rcPhone.value = study.phone || '';
      els.rcReferringDoctor.value = study.referring_doctor || '';
    }
    els.rcModality.value = study.modality || 'X-Ray';
    els.rcStudyName.value = study.study_name || '';
    els.rcOriginalPrice.value = study.original_price ?? study.price ?? 0;
    els.rcDiscountAmount.value = study.discount_amount ?? 0;
    const currentUser = RIS.getCurrentUser ? RIS.getCurrentUser() : null;
    const toggles = RIS.facilityMode?.getEffectiveFeatureToggles?.() || {};
    const lockedForReception = Boolean(study.receipt_locked && toggles.lock_after_receipt_print !== false && (!currentUser || currentUser.role !== 'admin'));
    els.rcOriginalPrice.disabled = lockedForReception;
    els.rcDiscountAmount.disabled = lockedForReception;
    if (lockedForReception) {
      els.requestChangeSubtitle.textContent = `${study.full_name} · ${study.accession_number} — 🔒 تم طباعة الإيصال (تعديل السعر/الخصم مقفل لغير المدير)`;
    }
    els.rcPrice.value = RIS.formatCurrency(Math.max(0, Math.round((Number(study.original_price ?? study.price ?? 0) - Number(study.discount_amount ?? 0)) * 100) / 100));
    els.rcPaid.value = study.paid_amount || 0;
    els.rcPaymentMethod.value = study.payment_method || 'Cash';
    const rcDebtorEl = document.getElementById('rc_debtor_type');
    const rcEntityEl = document.getElementById('rc_contracted_entity_id');
    const rcEntityWrap = document.getElementById('rcContractedEntityWrap');
    if (rcDebtorEl) rcDebtorEl.value = study.debtor_type === 'entity' ? 'entity' : 'patient';
    if (rcEntityEl) rcEntityEl.value = study.contracted_entity_id ? String(study.contracted_entity_id) : '';
    rcEntityWrap?.classList.toggle('hidden', rcDebtorEl?.value !== 'entity');
    setRequestChangeType(safeType);
    const instantMode = document.querySelector('input[name="rc_mode"][value="instant"]');
    if (instantMode) instantMode.checked = true;
    syncRequestChangeMode();
    els.requestChangeModal.classList.remove('hidden');
  }

  function closeRequestChangeModal() {
    els.requestChangeModal.classList.add('hidden');
  }

  function updateRcNetPrice() {
    const original = Math.max(0, Number(els.rcOriginalPrice.value) || 0);
    const discount = Math.max(0, Number(els.rcDiscountAmount.value) || 0);
    const net = Math.max(0, Math.round((original - discount) * 100) / 100);
    els.rcPrice.value = RIS.formatCurrency(net);
  }

  els.rcOriginalPrice?.addEventListener('input', updateRcNetPrice);
  els.rcDiscountAmount?.addEventListener('input', updateRcNetPrice);

  function syncRequestChangeMode() {
    const instant = document.querySelector('input[name="rc_mode"]:checked')?.value === 'instant';
    els.rcManagerPinRow?.classList.toggle('hidden', !instant);
  }
  document.querySelectorAll('input[name="rc_mode"]').forEach(input => input.addEventListener('change', syncRequestChangeMode));

  els.closeRequestChangeModalBtn?.addEventListener('click', closeRequestChangeModal);
  els.closeRequestChangeModalBtn2?.addEventListener('click', closeRequestChangeModal);
  els.requestChangeModal?.addEventListener('click', (e) => {
    if (e.target === els.requestChangeModal) closeRequestChangeModal();
  });
  document.getElementById('rcTypeSelector')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rc-type]');
    if (btn) setRequestChangeType(btn.dataset.rcType);
  });

  document.getElementById('rc_debtor_type')?.addEventListener('change', (e) => {
    document.getElementById('rcContractedEntityWrap')?.classList.toggle('hidden', e.target.value !== 'entity');
  });

  els.requestChangeForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = els.rcStudyId.value;
    const type = els.rcRequestType.value;
    const reason = els.rcReason.value.trim();
    if (type === 'edit' && (!state.requestChangeSnapshot || state.requestChangeSnapshot.id !== String(id))) {
      RIS.showToast('أعد فتح الحالة لتحميل الرصيد الحالي.', 'warning'); return;
    }
    if (!reason) {
      RIS.showToast('يرجى إدخال سبب الطلب', 'warning');
      return;
    }
    const mode = document.querySelector('input[name="rc_mode"]:checked')?.value || 'instant';
    const rcDebtorType = document.getElementById('rc_debtor_type')?.value || 'patient';
    const rcEntityIdRaw = document.getElementById('rc_contracted_entity_id')?.value || '';
    const rcEntityId = rcDebtorType === 'entity' && rcEntityIdRaw ? Number(rcEntityIdRaw) : null;

    els.rcSubmitBtn.disabled = true;
    els.rcSubmitBtn.textContent = 'جاري التنفيذ...';
    try {
      if (mode === 'instant') {
        const pin = els.rcManagerPin.value.trim();
        if (!pin) {
          RIS.showToast('أدخل رمز المدير للتنفيذ الفوري، أو اختر إرسال الطلب للموافقة', 'warning');
          els.rcSubmitBtn.disabled = false;
          els.rcSubmitBtn.textContent = 'تأكيد الطلب';
          return;
        }
        if (type === 'edit') {
          await RIS.apiFetch(`/api/studies/${id}/edit-details`, {
            method: 'PUT',
            body: {
              manager_pin: pin,
              reason,
              full_name: els.rcFullName.value.trim(),
              age: els.rcAge.value === '' ? null : els.rcAge.value,
              phone: els.rcPhone.value.trim(),
              referring_doctor: els.rcReferringDoctor.value.trim(),
              modality: els.rcModality.value,
              study_name: els.rcStudyName.value.trim(),
              original_price: Number(els.rcOriginalPrice.value),
              discount_amount: Number(els.rcDiscountAmount.value) || 0,
              paid_amount: Number(els.rcPaid.value),
              expected_paid_amount: state.requestChangeSnapshot.paid,
              expected_price: state.requestChangeSnapshot.price,
              payment_method: els.rcPaymentMethod.value,
              debtor_type: rcDebtorType,
              contracted_entity_id: rcEntityId
            }
          });
        } else if (type === 'cancel') {
          await RIS.apiFetch(`/api/studies/${id}/cancel`, {
            method: 'POST',
            body: { manager_pin: pin, reason, refund_amount: Number(els.rcRefundAmount.value) || 0, refund_payment_method: els.rcRefundMethod.value }
          });
        } else if (type === 'reschedule') {
          await RIS.apiFetch(`/api/studies/${id}/reschedule`, {
            method: 'POST',
            body: { manager_pin: pin, reason, scheduled_date: els.rcScheduledDate.value }
          });
        }
        RIS.showToast('تم تنفيذ الطلب بنجاح', 'success');
        closeRequestChangeModal();
        await Promise.all([loadStudies(true), loadStats(), loadReceptionDebts(true)]);
      } else {
        const body = { request_type: type, reason };
        if (type === 'edit') {
          body.full_name = els.rcFullName.value.trim();
          body.age = els.rcAge.value === '' ? null : els.rcAge.value;
          body.phone = els.rcPhone.value.trim();
          body.referring_doctor = els.rcReferringDoctor.value.trim();
          body.modality = els.rcModality.value;
          body.study_name = els.rcStudyName.value.trim();
          body.original_price = Number(els.rcOriginalPrice.value);
          body.discount_amount = Number(els.rcDiscountAmount.value) || 0;
          body.paid_amount = Number(els.rcPaid.value);
          body.expected_paid_amount = state.requestChangeSnapshot.paid;
          body.expected_price = state.requestChangeSnapshot.price;
          body.payment_method = els.rcPaymentMethod.value;
          body.debtor_type = rcDebtorType;
          body.contracted_entity_id = rcEntityId;
        } else if (type === 'cancel') {
          body.refund_amount = Number(els.rcRefundAmount.value) || 0;
          body.refund_payment_method = els.rcRefundMethod.value;
        } else if (type === 'reschedule') {
          body.scheduled_date = els.rcScheduledDate.value;
        }
        await RIS.apiFetch(`/api/studies/${id}/request-change`, { method: 'POST', body });
        RIS.showToast('تم إرسال الطلب إلى المدير للموافقة', 'success');
        closeRequestChangeModal();
        await loadStudies(true);
      }
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.rcSubmitBtn.disabled = false;
      els.rcSubmitBtn.textContent = 'تأكيد الطلب';
    }
  });

  // ─── Manager PIN Prompt (for protected actions like delete) ─────────────

  let managerPinCallback = null;

  function openManagerPinPrompt(message, onConfirm) {
    els.managerPinMessage.textContent = message || 'هذا الإجراء محجوز للمدیر. أدخل رمز المدير للمتابعة.';
    els.managerPinInput.value = '';
    managerPinCallback = onConfirm;
    els.managerPinModal.classList.remove('hidden');
    els.managerPinInput.focus();
  }

  function closeManagerPinPrompt() {
    els.managerPinModal.classList.add('hidden');
    managerPinCallback = null;
  }

  els.closeManagerPinModalBtn?.addEventListener('click', closeManagerPinPrompt);
  els.managerPinModal?.addEventListener('click', (e) => {
    if (e.target === els.managerPinModal) closeManagerPinPrompt();
  });
  els.managerPinForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = els.managerPinInput.value.trim();
    const cb = managerPinCallback;
    if (!pin || !cb) { closeManagerPinPrompt(); return; }
    try {
      await cb(pin);
      closeManagerPinPrompt();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Daily Expense Recording ───────────────────────────────────────────

  function todayDateStr() {
    const d = new Date();
    const tz = d.getTimezoneOffset() * 60000;
    return new Date(d - tz).toISOString().slice(0, 10);
  }

  async function loadTodayExpenses() {
    try {
      const data = await RIS.apiFetch(`/api/daily-expenses?date=${todayDateStr()}`);
      const rows = (data && data.expenses) ? data.expenses : [];
      const total = (data && data.total) || 0;
      els.expenseModalTotal.textContent = `الإجمالي: ${RIS.formatCurrency(total)}`;
      if (!rows.length) {
        els.expenseModalList.innerHTML = `<div class="text-xs text-slate-400 text-center py-4">لا توجد مصروفات مسجلة اليوم</div>`;
        return;
      }
      els.expenseModalList.innerHTML = rows.map((e) => `
        <div class="flex items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2">
          <div class="min-w-0">
            <div class="font-semibold text-[#0B1F3A] truncate">${RIS.escapeHtml(e.category)}</div>
            <div class="text-[10px] text-slate-500 truncate">${RIS.escapeHtml(e.description || '—')}</div>
          </div>
          <div class="font-mono font-bold text-rose-700 tabular-nums whitespace-nowrap">${RIS.formatCurrency(e.amount)}</div>
        </div>
      `).join('');
    } catch (err) {
      // silent — expenses list is secondary
    }
  }

  function openExpenseModal() {
    els.expenseAmount.value = '';
    els.expenseDescription.value = '';
    els.expenseCategory.value = 'مستلزمات طبية';
    els.expenseModal.classList.remove('hidden');
    loadTodayExpenses();
    els.expenseAmount.focus();
  }

  function closeExpenseModal() {
    els.expenseModal.classList.add('hidden');
  }

  els.openExpenseModalBtn?.addEventListener('click', openExpenseModal);
  els.closeExpenseModalBtn?.addEventListener('click', closeExpenseModal);
  els.closeExpenseModalBtn2?.addEventListener('click', closeExpenseModal);
  els.expenseModal?.addEventListener('click', (e) => {
    if (e.target === els.expenseModal) closeExpenseModal();
  });

  els.expenseForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number(els.expenseAmount.value);
    if (!amount || amount <= 0) {
      RIS.showToast('أدخل مبلغ المصروف بشكل صحيح', 'warning');
      return;
    }
    els.expenseSubmitBtn.disabled = true;
    els.expenseSubmitBtn.textContent = 'جاري التسجيل...';
    try {
      await RIS.apiFetch('/api/daily-expenses', {
        method: 'POST',
        body: {
          amount,
          category: els.expenseCategory.value,
          description: els.expenseDescription.value.trim(),
          expense_date: todayDateStr()
        }
      });
      RIS.showToast('تم تسجيل المصروف وتحديث صافي الخزينة', 'success');
      closeExpenseModal();
      await Promise.all([loadStats(), loadTodayExpenses()]);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.expenseSubmitBtn.disabled = false;
      els.expenseSubmitBtn.textContent = 'تسجيل المصروف';
    }
  });

  // ─── Submit New Study ───────────────────────────────────────────────────

  els.studyForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.submitStudyBtn.disabled = true;
    els.submitStudyBtn.textContent = 'جاري التسجيل...';

    // Capture contact details before the successful submission resets the form.
    const refDocName = els.referringDoctor.value.trim();
    const refDocPhone = els.referringDoctorPhone.value.trim();
    try {
      const debtorTypeVal = document.getElementById('debtor_type')?.value || 'patient';
      const contractedEntityRaw = document.getElementById('contracted_entity_id')?.value || '';
      const providerRaw = document.getElementById('performing_provider_id')?.value || '';
      const presetRaw = document.getElementById('selected_preset_id')?.value || '';
      const payload = {
        patient_id: els.selectedPatientId.value || undefined,
        full_name: els.fullName.value.trim(),
        english_name: els.patientEnglishName ? els.patientEnglishName.value.trim() : undefined,
        age: els.age.value !== '' ? Number(els.age.value) : null,
        gender: els.gender.value,
        phone: els.phone.value.trim(),
        referring_doctor: refDocName,
        modality: els.modality.value,
        study_name: els.studyName.value.trim(),
        performing_provider_id: providerRaw ? Number(providerRaw) : null,
        preset_id: presetRaw ? Number(presetRaw) : undefined,
        original_price: Number(els.originalPrice.value),
        discount_amount: els.discountAmount.value !== '' ? Number(els.discountAmount.value) : 0,
        price: netPrice(),
        paid_amount: els.paidAmount.value !== '' ? Number(els.paidAmount.value) : 0,
        payment_method: els.paymentMethod.value,
        debtor_type: debtorTypeVal,
        contracted_entity_id: debtorTypeVal === 'entity' && contractedEntityRaw ? Number(contractedEntityRaw) : null,
        technician_notes: els.technicianNotes.value.trim()
      };

      // Multi-item visit: item 1 (the main form) + every added card, all
      // registered under ONE Visit / Order id with independent Study ids.
      const visitItem1 = {
        modality: payload.modality,
        study_name: payload.study_name,
        preset_id: payload.preset_id,
        original_price: payload.original_price,
        discount_amount: payload.discount_amount,
        price: payload.price,
        paid_amount: payload.paid_amount,
        payment_method: payload.payment_method,
        technician_notes: payload.technician_notes
      };
      const extraVisitItems = (() => {
        assertExtraVisitItemsValid();
        return collectExtraVisitItems();
      })();
      for (let i = 0; i < extraVisitItems.length; i += 1) {
        const it = extraVisitItems[i];
        if (!it.study_name) throw new Error(`اسم العنصر رقم ${i + 2} في الزيارة مطلوب.`);
        if (it.paid_amount > it.price) throw new Error(`المدفوع للعنصر رقم ${i + 2} لا يمكن أن يزيد عن تكلفته.`);
      }
      payload.items = [visitItem1, ...extraVisitItems];

      const created = await RIS.apiFetch('/api/studies', {
        method: 'POST',
        body: payload
      });

      state.lastCreatedStudy = created;
      els.printLastReceiptBtn.disabled = false;
      resetFormCompletely();
      const itemCount = Array.isArray(created.items) && created.items.length ? created.items.length : 1;
      RIS.showToast(
        itemCount > 1
          ? `تم تسجيل الزيارة بنجاح (${itemCount} عناصر) — رقم الملف (Case ID): ${created.patient_code} · رقم الزيارة: ${created.visit_accession_number || created.accession_number}`
          : `تم تسجيل الحالة بنجاح — رقم الملف (Case ID): ${created.patient_code} · ${created.accession_number}`,
        'success'
      );
      await Promise.all([loadStudies(true), loadStats(), loadReceptionDebts(true)]);
      RIS.previewThermalReceipt(created, created.queue_number);

      // Persist the referring doctor's WhatsApp number (if provided) for future autocomplete.
      if (refDocName && RIS.formatWhatsAppPhone(refDocPhone)) {
        try {
          await RIS.apiFetch('/api/referring-doctor-contacts', {
            method: 'PUT',
            body: { doctor_name: refDocName, whatsapp_phone: refDocPhone }
          });
          referringPhoneCache.set(refDocName.toLowerCase(), refDocPhone);
        } catch (_) {
          RIS.showToast('تم تسجيل الحالة، لكن تعذر حفظ رقم واتساب الطبيب. أعد حفظه من ملف الحالة.', 'warning');
        }
      }
      // Registration also saves new names even when no phone was entered.
      referringDoctorLoaded = false;
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.submitStudyBtn.disabled = false;
      els.submitStudyBtn.textContent = 'حفظ الحالة وطباعة الإيصال';
    }
  });

  els.printLastReceiptBtn?.addEventListener('click', () => {
    if (state.lastCreatedStudy) {
      RIS.previewThermalReceipt(state.lastCreatedStudy, state.lastCreatedStudy.queue_number);
    }
  });

  // ─── Filters & Auto-Refresh ─────────────────────────────────────────────

  document.querySelectorAll('.date-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dateFilter = btn.dataset.dateFilter;
      document.querySelectorAll('.date-filter-btn').forEach((b) => {
        const active = b.dataset.dateFilter === state.dateFilter;
        b.className = active
          ? 'date-filter-btn px-3 py-1 text-xs font-bold rounded-lg bg-white text-[#0B1F3A] shadow-sm whitespace-nowrap'
          : 'date-filter-btn px-3 py-1 text-xs font-medium rounded-lg text-slate-600 hover:text-slate-900 whitespace-nowrap';
      });
      loadStudies();
    });
  });

  document.querySelectorAll('.mod-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.modalityFilter = btn.dataset.modalityFilter;
      document.querySelectorAll('.mod-filter-btn').forEach((b) => {
        const active = b.dataset.modalityFilter === state.modalityFilter;
        b.className = active
          ? 'mod-filter-btn px-2.5 py-1 text-xs font-bold rounded-lg bg-white text-[#0B1F3A] shadow-sm whitespace-nowrap'
          : 'mod-filter-btn px-2.5 py-1 text-xs font-medium rounded-lg text-slate-600 hover:text-slate-900 whitespace-nowrap';
      });
      loadStudies();
    });
  });

  els.statusFilterSelect?.addEventListener('change', () => {
    state.statusFilter = els.statusFilterSelect.value;
    loadStudies();
  });

  let tableSearchTimer = null;
  els.tableSearchInput?.addEventListener('input', () => {
    clearTimeout(tableSearchTimer);
    tableSearchTimer = setTimeout(() => {
      state.searchQuery = els.tableSearchInput.value.trim();
      loadStudies();
    }, 200);
  });

  els.manualRefreshBtn?.addEventListener('click', () => {
    loadStudies();
    loadStats();
    RIS.showToast('تم تحديث القائمة', 'info', 1800);
  });

  function setupAutoRefresh() {
    if (state.refreshTimer) clearInterval(state.refreshTimer);
    if (state.autoRefresh) {
      state.refreshTimer = setInterval(() => {
        if (document.hidden) return;
        loadStudies(true);
        loadStats(true);
      }, 15000);
    }
  }

  els.toggleAutoRefreshBtn?.addEventListener('click', () => {
    state.autoRefresh = !state.autoRefresh;
    els.toggleAutoRefreshBtn.textContent = state.autoRefresh
      ? 'التحديث التلقائي: مفعل'
      : 'التحديث التلقائي: متوقف';
    setupAutoRefresh();
  });

  // ─── Unified Patient Study Folder Modal ─────────────────────────────────

  function syncFolderModalHeader(study) {
    if (!study) return;
    const st = RIS.statusMeta(study.status);
    els.folderCaseIdBadge.textContent = `Case ID: ${study.patient_code || study.patient_id || '—'}`;
    els.folderAccession.textContent = study.accession_number || '—';
    els.folderPatientCode.textContent = study.phone ? `هاتف ${study.phone}` : 'بدون هاتف';
    els.folderModality.textContent = study.modality || '—';
    els.folderModalTitle.textContent = `ملف الحالة: ${study.full_name}`;
    els.folderStudyName.textContent = study.study_name || '—';
    els.folderDiskPath.textContent = study.folder_path || `uploads/patient_${study.patient_id}/study_${study.id}`;

    const vocab = RIS.getFacilityVocabulary();
    const readyPdfUrl = study.comprehensive_pdf_url || study.approved_pdf_url || '';
    const reportLabel = study.status === 'completed'
      ? readyPdfUrl ? 'الملف الموحّد جاهز للتسليم'
        : study.approved_pdf_revision ? 'التقرير معتمد — الملف قيد التجهيز' : 'التقرير الطبي معتمد'
      : study.status === 'in_review'
        ? `تم الإرسال إلى ${study.assigned_doctor_name || vocab.specialistTitle} ✓ (قيد المراجعة)`
        : study.status === 'ready_for_review'
          ? `جاهز لمراجعة ${vocab.specialistTitle} (تم التنبيه)`
          : study.report_text && study.report_text.trim()
            ? 'التقرير قيد الكتابة (مسودة محفوظة)'
            : `التقرير لم يُعتمد بعد — بانتظار ${vocab.specialistTitle}`;
    els.folderReportStatusText.textContent = reportLabel;
    els.folderReportStatusText.className = `text-sm ${st.textClass}`;
    if (readyPdfUrl) {
      els.folderApprovedPdfLink.href = readyPdfUrl;
      els.folderApprovedPdfLink.download = `${study.accession_number || study.id}-unified.pdf`;
    } else {
      els.folderApprovedPdfLink.removeAttribute('href');
    }
    els.folderApprovedPdfLink.classList.toggle('hidden', !readyPdfUrl);

    const imgCount = Number(study.image_count ?? state.activeFolderImages.length) || 0;
    const pacsAllowed = !window.RISFacilityMode || window.RISFacilityMode.isPacsAllowed(null, study);
    const pacsBadge = pacsAllowed && (study.images_ready || study.pacs_status === 'Images Ready')
      ? ' · صور PACS جاهزة (Images Ready)'
      : pacsAllowed && study.pacs_status === 'mwl_pushed'
        ? ' · تم إرسال الفحص لقائمة عمل الجهاز (MWL)'
        : '';
    els.folderImageCountText.textContent = `${imgCount} صورة مرفوعة${pacsBadge}`;
    els.folderGallerySubCount.textContent = `${imgCount} صورة`;
    els.folderPhoneMeta.textContent = study.phone
      ? `هاتف المريض: ${study.phone}`
      : 'لا يوجد رقم هاتف مسجل لهذا المريض';

    // Reset Unified PDF download button label
    els.folderDownloadPdfBtn.disabled = false;
    els.folderDownloadPdfLabel.textContent = 'تحميل ومشاركة ملف الحالة كامل (PDF واحد)';

    // Selective WhatsApp button is always active (modal lets receptionist enter/edit phone inline)
    if (study.phone && String(study.phone).trim()) {
      els.folderMissingPhoneBar.classList.add('hidden');
    } else {
      els.folderQuickPhoneInput.value = '';
      els.folderMissingPhoneBar.classList.remove('hidden');
    }

    // Print PDF button state — Single Source of Truth (server-generated Final PDF only)
    const hasFinalPdf = Boolean(study.status === 'completed' && (study.comprehensive_pdf_url || study.approved_pdf_revision));
    els.folderPrintReportBtn.disabled = !hasFinalPdf;
    els.folderPrintReportBtn.classList.toggle('opacity-50', els.folderPrintReportBtn.disabled);
    els.folderPrintReportBtn.classList.toggle('cursor-not-allowed', els.folderPrintReportBtn.disabled);
    els.folderQueueOutboxBtn?.classList.toggle('hidden', !hasFinalPdf);
    els.folderDownloadPdfLabel.textContent = hasFinalPdf
      ? 'طباعة / فتح ملف PDF النهائي المعتمد'
      : 'تجهيز أرشيف الصور وملفات PDF';

    // Dynamic Send-to-Specialist button state
    const notifySpan = els.folderNotifyDoctorBtn.querySelector('span');
    if (study.status === 'in_review') {
      notifySpan.textContent = study.assigned_doctor_name
        ? `تم الإرسال ✓ (${study.assigned_doctor_name})`
        : 'تم الإرسال ✓';
      els.folderNotifyDoctorBtn.className = 'flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold shadow-sm transition-colors text-center';
    } else if (study.status === 'completed') {
      notifySpan.textContent = vocab.resendButtonLabel;
      els.folderNotifyDoctorBtn.className = 'flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors text-center';
    } else {
      notifySpan.textContent = vocab.sendButtonLabel;
      els.folderNotifyDoctorBtn.className = 'flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors text-center';
    }
  }

  function renderFolderDocuments(documents) {
    state.activeFolderDocuments = Array.isArray(documents) ? documents : [];
    const docs = state.activeFolderDocuments;
    els.folderDocumentsWrap.classList.toggle('hidden', !docs.length);
    els.folderDocumentsCount.textContent = String(docs.length);
    els.folderDocumentsList.innerHTML = docs.map((d) => `
      <div class="pdf-card">
        <div class="pdf-card-icon" aria-hidden="true">PDF</div>
        <div class="pdf-card-body">
          <div class="pdf-card-name" dir="auto" title="${RIS.escapeHtml(d.display_name || d.filename)}">${RIS.escapeHtml(d.display_name || d.filename)}</div>
          <div class="pdf-card-meta">${RIS.escapeHtml(RIS.formatFileSize(d.size))}${d.uploaded_at ? ` · ${RIS.escapeHtml(RIS.formatDateTime(d.uploaded_at))}` : ''}</div>
        </div>
        <div class="pdf-card-actions">
          <a href="${RIS.escapeHtml(d.url)}" target="_blank" rel="noopener" class="pdf-card-open">فتح / معاينة</a>
          <button type="button" data-img-delete="${RIS.escapeHtml(d.filename)}" data-kind="pdf" class="pdf-card-del">حذف</button>
        </div>
      </div>
    `).join('');
  }

  function renderFolderImages(images, documents, imagesPurgedFlag = undefined) {
    if (documents !== undefined) renderFolderDocuments(documents);
    if (imagesPurgedFlag !== undefined) {
      state.activeFolderImagesPurged = Boolean(imagesPurgedFlag);
    }
    state.activeFolderImages = images || [];
    els.folderImageCountText.textContent = `${state.activeFolderImages.length} صورة مرفوعة`;
    els.folderGallerySubCount.textContent = `${state.activeFolderImages.length} صورة`;

    if (!state.activeFolderImages.length) {
      const activeStudy = state.studiesMap.get(String(state.activeFolderStudyId));
      const isPurged = Boolean(state.activeFolderImagesPurged || (activeStudy && activeStudy.images_purged));
      els.folderImagesGrid.innerHTML = isPurged
        ? `
          <div class="col-span-full py-8 px-4 text-center border border-teal-200 rounded-xl bg-teal-50/70">
            <div class="text-xs font-bold text-teal-900 leading-relaxed">ملف المريض والتقرير الطبي مكتملان، وتمت أرشفة الصور الخام تلقائياً لتوفير المساحة</div>
          </div>
        `
        : `
          <div class="col-span-full py-10 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/70">
            <div class="text-xs font-semibold text-slate-500">لا توجد صور مرفوعة داخل هذا المجلد حتى الآن</div>
            <div class="text-[11px] text-slate-400 mt-1">اسحب صور السونار أو الأشعة في منطقة الرفع أعلاه لإضافتها فوراً</div>
          </div>
        `;
      return;
    }

    els.folderImagesGrid.innerHTML = state.activeFolderImages.map((img, idx) => `
      <div class="group bg-slate-50 border border-slate-200/90 rounded-xl overflow-hidden flex flex-col hover:border-teal-400 transition-colors">
        <button type="button" data-img-open="${idx}" class="relative aspect-[4/3] w-full bg-[#071426] overflow-hidden focus:outline-none">
          <img src="${RIS.escapeHtml(img.url)}" alt="${RIS.escapeHtml(img.filename)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200">
        </button>
        <div class="p-2.5 flex items-center justify-between gap-2 bg-white border-t border-slate-100">
          <div class="min-w-0">
            <div class="text-[11px] font-mono text-slate-700 truncate" dir="ltr" title="${RIS.escapeHtml(img.filename)}">${RIS.escapeHtml(img.filename)}</div>
            <div class="text-[10px] text-slate-400 font-mono tabular-nums">${RIS.escapeHtml(RIS.formatFileSize(img.size))}</div>
          </div>
          <button type="button" data-img-delete="${RIS.escapeHtml(img.filename)}" class="px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0">
            حذف
          </button>
        </div>
      </div>
    `).join('');
  }

  async function loadFolderImages(studyId, silent = false) {
    try {
      const data = await RIS.apiFetch(`/api/studies/${studyId}/images`);
      if (String(state.activeFolderStudyId) !== String(studyId)) return;
      els.folderDiskPath.textContent = data.folder || els.folderDiskPath.textContent;
      renderFolderImages(data.images || [], data.documents || [], Boolean(data.images_purged));
      const existing = state.studiesMap.get(String(studyId));
      if (existing) {
        existing.image_count = (data.images || []).length;
      }
    } catch (err) {
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  function renderFolderPatientHistory(studies) {
    state.activeFolderHistory = Array.isArray(studies) ? studies : [];
    els.folderHistoryCount.textContent = `${state.activeFolderHistory.length} ${state.activeFolderHistory.length === 1 ? 'فحص' : 'فحوصات'}`;

    if (!state.activeFolderHistory.length) {
      els.folderHistoryList.innerHTML = `<div class="col-span-full py-3 text-center text-xs text-slate-400">لا توجد فحوصات مسجلة في هذا الملف.</div>`;
      return;
    }

    els.folderHistoryList.innerHTML = state.activeFolderHistory.map((item) => {
      const isActive = String(item.id) === String(state.activeFolderStudyId);
      const st = RIS.statusMeta(item.status);
      const count = Array.isArray(item.images) ? item.images.length : (Number(item.image_count) || 0);
      const hasReport = Boolean(item.report_text && item.report_text.trim());
      return `
        <div class="rounded-xl border p-3 transition-colors ${isActive ? 'border-teal-600 bg-teal-50/70' : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300'}">
          <div class="flex items-start justify-between gap-2">
            <button type="button" data-history-select="${item.id}" class="text-right min-w-0 flex-1">
              <div class="flex items-center gap-1.5 text-[11px] font-mono">
                <span class="font-bold text-teal-700">${RIS.escapeHtml(item.modality)}</span>
                <span class="text-slate-300">·</span>
                <span class="text-slate-500">${RIS.escapeHtml(RIS.formatDateTime(item.created_at))}</span>
              </div>
              <div class="text-xs font-bold text-[#0B1F3A] mt-0.5 truncate">${RIS.escapeHtml(item.study_name)}</div>
              <div class="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-1.5 tabular-nums">
                <span class="font-mono">${RIS.escapeHtml(item.accession_number)}</span>
                <span class="text-slate-300">·</span>
                <span class="${st.textClass}">${RIS.escapeHtml(st.shortLabel)}</span>
                <span class="text-slate-300">·</span>
                <span>${count} صور</span>
              </div>
            </button>
            <div class="flex flex-col items-end gap-1 shrink-0">
              ${isActive
                ? `<span class="text-[10px] font-bold text-teal-800">المعروض حالياً</span>`
                : `<button type="button" data-history-select="${item.id}" class="px-2 py-1 text-[11px] font-bold text-[#0B1F3A] bg-white border border-slate-200 hover:border-teal-500 rounded-lg">فتح</button>`
              }
              ${hasReport
                ? `<button type="button" data-history-report="${item.id}" class="text-[11px] font-bold text-teal-700 hover:underline">عرض التقرير</button>`
                : ''
              }
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  async function loadFolderPatientHistory(patientId, preloadedDossier = null) {
    if (!patientId) return;
    try {
      const dossier = preloadedDossier || await RIS.getPatientHistory(patientId);
      if (!state.activeFolderStudyId) return;
      state.activeFolderPatient = dossier.patient || null;
      const list = Array.isArray(dossier.studies) ? dossier.studies : [];
      list.forEach((item) => state.studiesMap.set(String(item.id), item));
      renderFolderPatientHistory(list);
    } catch (_) {}
  }

  async function loadFolderArchives(patientId) {
    try {
      const { archives } = await RIS.getPatientArchiveCount(patientId);
      if (String(state.activeFolderPatient?.id) !== String(patientId)) return;
      const section = document.getElementById('folderSavedArchives');
      section.querySelector('ul').innerHTML = archives.map(file => `<li>
        <a class="font-bold text-teal-800 underline"
          href="/api/patients/${encodeURIComponent(patientId)}/archive-content?file=${encodeURIComponent(file.filename)}"
          download="${RIS.escapeHtml(file.filename)}">${RIS.escapeHtml(file.display_name)}</a>
        <span class="text-xs text-slate-500">${RIS.escapeHtml(RIS.formatDateTime(file.uploaded_at))}</span>
      </li>`).join('');
      section.classList.toggle('hidden', !archives.length);
    } catch (error) {
      if (String(state.activeFolderPatient?.id) === String(patientId)) RIS.showToast(error.message, 'warning');
    }
  }

  async function openStudyFolderModal(study, preloadedDossier = null) {
    if (String(state.activeFolderPatient?.id) !== String(study.patient_id)) {
      document.getElementById('folderSavedArchives').classList.add('hidden');
    }
    state.activeFolderStudyId = study.id;
    state.activeFolderPatient = (preloadedDossier && preloadedDossier.patient) || {
      id: study.patient_id,
      patient_code: study.patient_code,
      full_name: study.full_name,
      age: study.age,
      gender: study.gender,
      phone: study.phone,
      referring_doctor: study.referring_doctor
    };
    state.activeFolderImages = [];
    state.priorAttachments = [];
    renderPriorAttachments();
    syncPriorAttachmentsGate();
    renderFolderDocuments([]);
    syncFolderReferringDoctor(study);
    els.folderUploadProgressWrap.classList.add('hidden');
    els.folderImagesGrid.innerHTML = `<div class="col-span-full py-10 text-center text-xs text-slate-400">جاري تحميل صور المجلد...</div>`;
    syncFolderModalHeader(study);
    els.studyFolderModal.classList.remove('hidden');
    void loadFolderArchives(study.patient_id);

    if (preloadedDossier && Array.isArray(preloadedDossier.studies)) {
      renderFolderPatientHistory(preloadedDossier.studies);
    } else {
      els.folderHistoryList.innerHTML = `<div class="col-span-full py-3 text-center text-xs text-slate-400">جاري تحميل سجل الحالة...</div>`;
      loadFolderPatientHistory(study.patient_id);
    }

    try {
      const fresh = await RIS.apiFetch(`/api/studies/${study.id}`);
      state.studiesMap.set(String(fresh.id), fresh);
      if (String(state.activeFolderStudyId) === String(fresh.id)) {
        syncFolderModalHeader(fresh);
      }
    } catch (_) {}
    await loadFolderImages(study.id);
    void refreshPriorAttachments(study.patient_id);
  }

  // ── Patient Prior Studies Archive (Pro Add-on) — reception intake ──
  function isPriorArchiveLicensed() {
    return RIS.isFeatureLicensed ? RIS.isFeatureLicensed('prior_studies_archive') : false;
  }

  function syncPriorAttachmentsGate() {
    const licensed = isPriorArchiveLicensed();
    els.priorAttachmentsActive.classList.toggle('hidden', !licensed);
    els.priorProLockedBtn.classList.toggle('hidden', licensed);
  }

  function formatPriorBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  }

  function renderPriorAttachments() {
    const items = Array.isArray(state.priorAttachments) ? state.priorAttachments : [];
    els.priorAttachmentsCount.textContent = `${items.length} ملف`;
    els.priorAttachmentsCount.classList.toggle('hidden', !items.length);
    if (!items.length) {
      els.priorAttachmentsList.innerHTML = `<div class="md:col-span-2 py-3 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">لا توجد فحوصات أو تحاليل سابقة مضافة لهذا المريض بعد.</div>`;
      return;
    }
    els.priorAttachmentsList.innerHTML = items.map((item) => `
      <div class="flex items-center justify-between gap-2 rounded-xl border ${item.is_image ? 'border-indigo-200 bg-indigo-50/40' : 'border-rose-200 bg-rose-50/40'} px-3 py-2.5">
        <button type="button" data-prior-att-open="${item.id}" class="text-right min-w-0 flex-1">
          <div class="text-xs font-bold text-[#0B1F3A] truncate">${RIS.escapeHtml(item.title)}</div>
          <div class="text-[10px] text-slate-500 font-mono mt-0.5 tabular-nums">${RIS.escapeHtml(item.category)} · ${formatPriorBytes(item.file_size)} · ${RIS.escapeHtml(RIS.formatDateTime(item.created_at))}</div>
        </button>
        <div class="flex items-center gap-1.5 shrink-0">
          <a href="${RIS.escapeHtml(item.download_url)}" download class="px-2 py-1 text-[11px] font-bold text-teal-800 bg-white border border-slate-200 hover:border-teal-500 rounded-lg">تنزيل</a>
          <button type="button" data-prior-att-delete="${item.id}" class="px-2 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-100 rounded-lg">حذف</button>
        </div>
      </div>
    `).join('');
  }

  async function refreshPriorAttachments(patientId, silent = false) {
    if (!patientId || !isPriorArchiveLicensed()) return;
    try {
      const data = await RIS.apiFetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`);
      if (String(state.activeFolderPatient?.id) !== String(patientId)) return;
      state.priorAttachments = Array.isArray(data.attachments) ? data.attachments : [];
      renderPriorAttachments();
    } catch (err) {
      if (!silent) RIS.showToast(err.message, 'warning');
    }
  }

  async function uploadPriorAttachments(files) {
    const patientId = state.activeFolderPatient?.id;
    if (!patientId) return;
    const picked = Array.from(files || []).filter(Boolean);
    if (!picked.length) return;
    const formData = new FormData();
    picked.forEach((file) => formData.append('files', file, file.name));
    formData.append('category', 'prior_studies');
    els.priorUploadProgressWrap.classList.remove('hidden');
    els.priorUploadProgressLabel.textContent = 'جاري رفع الملفات إلى أرشيف المريض...';
    els.priorUploadProgressBar.style.width = '0%';
    els.priorUploadProgressPct.textContent = '0%';
    try {
      const data = await new Promise((resolve, reject) => {
        const meRequest = fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => response.ok ? response.json() : null)
          .then((me) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', `/api/patients/${encodeURIComponent(patientId)}/attachments`, true);
            xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
            if (me && me.csrf_token) xhr.setRequestHeader('X-CSRF-Token', me.csrf_token);
            xhr.upload.onprogress = (ev) => {
              if (ev.lengthComputable) {
                const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
                els.priorUploadProgressBar.style.width = `${pct}%`;
                els.priorUploadProgressPct.textContent = `${pct}%`;
              }
            };
            xhr.onload = () => {
              let payload = {};
              try { payload = JSON.parse(xhr.responseText || '{}'); } catch (_) {}
              if (xhr.status >= 200 && xhr.status < 300) {
                els.priorUploadProgressBar.style.width = '100%';
                els.priorUploadProgressPct.textContent = '100%';
                resolve(payload);
              } else {
                reject(new Error(payload.error || `فشل رفع الملفات (${xhr.status})`));
              }
            };
            xhr.onerror = () => reject(new Error('تعذر رفع الملفات. تأكد من الاتصال بالخادم المحلي.'));
            xhr.send(formData);
          })
          .catch(reject);
        return meRequest;
      });
      RIS.showToast(data.message || 'تم رفع الملفات بنجاح.', 'success');
      await refreshPriorAttachments(patientId, true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.priorUploadProgressWrap.classList.add('hidden');
      els.priorFileInput.value = '';
    }
  }

  async function deletePriorAttachment(id) {
    const patientId = state.activeFolderPatient?.id;
    if (!patientId || !window.confirm('هل تريد حذف هذا المرفق من ملف المريض نهائياً؟')) return;
    try {
      await RIS.apiFetch(`/api/patient-attachments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      RIS.showToast('تم حذف المرفق بنجاح.', 'success');
      await refreshPriorAttachments(patientId, true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  }

  function openPriorAttachment(id) {
    const item = state.priorAttachments.find((att) => String(att.id) === String(id));
    if (!item) return;
    if (item.is_image) {
      RIS.openImageLightbox(state.priorAttachments.filter((att) => att.is_image).map((att) => ({ url: att.url, filename: att.title })), 0);
      return;
    }
    window.open(item.url, '_blank', 'noopener');
  }

  let priorMobileQrTimer = null;
  function closePriorMobileQrModal() {
    els.priorMobileQrModal.classList.add('hidden');
    if (priorMobileQrTimer) { clearInterval(priorMobileQrTimer); priorMobileQrTimer = null; }
  }

  async function openPriorMobileQrModal() {
    const patientId = state.activeFolderPatient?.id;
    if (!patientId) return;
    try {
      const data = await RIS.apiFetch(`/api/patients/${encodeURIComponent(patientId)}/mobile-scan-token`, { method: 'POST', body: {} });
      els.priorMobileQrImg.src = data.qr_data_url;
      els.priorMobileQrUrl.textContent = data.upload_url;
      els.priorMobileQrPatient.textContent = `${data.patient.full_name} — ملف ${data.patient.patient_code}`;
      const expiryMs = Date.parse(data.expires_at);
      const tick = () => {
        const minutesLeft = Math.max(0, Math.ceil((expiryMs - Date.now()) / 60000));
        els.priorMobileQrTtl.textContent = String(minutesLeft);
        if (minutesLeft <= 0) closePriorMobileQrModal();
      };
      els.priorMobileQrModal.classList.remove('hidden');
      tick();
      if (priorMobileQrTimer) clearInterval(priorMobileQrTimer);
      priorMobileQrTimer = setInterval(tick, 20000);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  }

  function closeStudyFolderModal() {
    state.activeFolderStudyId = null;
    state.activeFolderPatient = null;
    state.activeFolderHistory = [];
    state.activeFolderImages = [];
    els.studyFolderModal.classList.add('hidden');
  }

  els.folderCopyCaseIdBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    const copyVal = study ? String(study.patient_code || study.patient_id || '') : '';
    if (!copyVal) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(copyVal);
      }
      RIS.showToast(`تم نسخ رقم الملف (Case ID): ${copyVal}`, 'success', 2200);
    } catch (_) {
      RIS.showToast(`رقم الملف (Case ID): ${copyVal}`, 'info', 2500);
    }
  });

  els.folderAddNewExamBtn?.addEventListener('click', () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    const pat = state.activeFolderPatient || (study ? {
      id: study.patient_id,
      patient_code: study.patient_code,
      full_name: study.full_name,
      age: study.age,
      gender: study.gender,
      phone: study.phone,
      referring_doctor: study.referring_doctor
    } : null);
    if (!pat) return;
    closeStudyFolderModal();
    selectExistingPatient(pat);
    els.studyForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  els.folderHistoryList?.addEventListener('click', async (e) => {
    const reportBtn = e.target.closest('button[data-history-report]');
    if (reportBtn) {
      const target = state.activeFolderHistory.find((item) => String(item.id) === String(reportBtn.dataset.historyReport));
      if (target) RIS.openPriorReportModal(target);
      return;
    }
    const selectBtn = e.target.closest('button[data-history-select]');
    if (selectBtn) {
      const targetId = selectBtn.dataset.historySelect;
      if (String(targetId) === String(state.activeFolderStudyId)) return;
      const target = state.activeFolderHistory.find((item) => String(item.id) === String(targetId));
      if (target) {
        state.activeFolderStudyId = target.id;
        syncFolderModalHeader(target);
        renderFolderPatientHistory(state.activeFolderHistory);
        await loadFolderImages(target.id);
      }
    }
  });

  els.closeFolderModalBtn?.addEventListener('click', closeStudyFolderModal);
  els.studyFolderModal?.addEventListener('click', (e) => {
    if (e.target === els.studyFolderModal) closeStudyFolderModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.studyFolderModal.classList.contains('hidden')) {
      if (!document.getElementById('risLightboxModal')) {
        closeStudyFolderModal();
      }
    }
  });

  els.folderPrintReportBtn?.addEventListener('click', () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study || study.status !== 'completed' || !(study.comprehensive_pdf_url || study.approved_pdf_revision)) {
      RIS.showToast('ملف PDF النهائي لم يُعتمد من الطبيب بعد — تُتاح الطباعة الفورية فور اعتماد التقرير.', 'warning');
      return;
    }
    guardUnpaidStudyDelivery(study, () => RIS.openApprovedPrint(study));
  });

  els.folderQueueOutboxBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study) return;
    try {
      const res = await RIS.queueApprovedPdfToWhatsAppOutbox(study, { recipient: 'patient' });
      if (res) RIS.showToast(res.duplicate ? 'التقرير موجود مسبقاً في صندوق واتساب.' : 'تمت إضافة ملف PDF النهائي لصندوق واتساب المؤجل.', 'success');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر إضافة الملف لصندوق واتساب.', 'error');
    }
  });

  let reportApprovedTimer = null;
  let readyStudyId = null;
  const notifiedApprovals = new Map();
  function showReportApprovedAlert(study) {
    if (notifiedApprovals.get(study.id) === study.approved_pdf_revision) return;
    notifiedApprovals.set(study.id, study.approved_pdf_revision);
    readyStudyId = study.id;
    els.reportApprovedAlertText.textContent = `${study.full_name} — ${study.study_name || study.modality || 'الفحص'}`;
    els.reportApprovedAlert.classList.remove('hidden');
    clearTimeout(reportApprovedTimer);
    reportApprovedTimer = setTimeout(() => els.reportApprovedAlert.classList.add('hidden'), 20000);
    RIS.playNotificationChime();
    RIS.notifyBrowser('ملف الفحص جاهز للتسليم', els.reportApprovedAlertText.textContent);
  }

  els.reportApprovedCloseBtn?.addEventListener('click', () => {
    els.reportApprovedAlert.classList.add('hidden');
  });
  els.reportApprovedOpenBtn?.addEventListener('click', async () => {
    const studyId = readyStudyId;
    if (!studyId) return;
    try {
      const study = await RIS.apiFetch(`/api/studies/${studyId}`);
      state.studiesMap.set(String(study.id), study);
      if (String(readyStudyId) === String(studyId)) els.reportApprovedAlert.classList.add('hidden');
      await openStudyFolderModal(study);
    } catch (error) {
      RIS.showToast(error.message, 'error');
    }
  });

  els.folderMergeArchiveBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study) return;
    const button = els.folderMergeArchiveBtn;
    const label = button.textContent;
    button.disabled = true;
    try {
      const ordered = await RIS.loadStudiesForMerge(study, state.activeFolderHistory || []);
      if (!ordered.length) return;
      button.textContent = 'جاري الدمج…';
      const result = await RIS.generateMultiStudyCasePdf(ordered, {
        content: 'all',
        open: true,
        filename: `${study.patient_code || study.id}_merged.pdf`
      });
      await RIS.saveCompiledPdf(study.id, result.blob, result.filename);
      await loadFolderArchives(study.patient_id);
      RIS.showToast(`تم حفظ الملف المدمج في أرشيف المريض (${result.studyCount} فحص)`, 'success');
    } catch (error) {
      RIS.showToast(error.message || 'تعذر إنشاء الملف المدمج', 'error');
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });

  els.folderPrintUnifiedBtn?.addEventListener('click', async () => {
    const studyId = state.activeFolderStudyId;
    if (!studyId) {
      RIS.showToast('اختر حالة أولاً قبل طباعة الملف الموحد', 'warning');
      return;
    }
    let study = state.studiesMap.get(String(studyId));
    try {
      const fresh = await RIS.apiFetch(`/api/studies/${studyId}`);
      state.studiesMap.set(String(fresh.id), fresh);
      study = fresh;
    } catch (_) {}
    if (!study) return;
    if (study.status === 'completed' && study.comprehensive_pdf_url) { RIS.openApprovedPrint(study); return; }
    RIS.openPrintExportModal({
      title: 'طباعة / تصدير ملف الحالة الموحد',
      studies: [study],
      defaultContent: 'all',
      onConfirm: async ({ content, action }) => {
        const originalLabel = els.folderPrintUnifiedBtn.textContent;
        els.folderPrintUnifiedBtn.disabled = true;
        els.folderPrintUnifiedBtn.textContent = 'جاري التجهيز...';
        try {
          const result = await RIS.compileCasePdf(study, {
            content,
            images: state.activeFolderImages,
            documents: state.activeFolderDocuments
          });
          if (action === 'print') {
            RIS.openPdfBlob(result.blob, result.filename);
            RIS.showToast(`تم فتح ملف PDF الموحد (${result.pageCount} صفحة) جاهزاً للطباعة`, 'success', 4500);
          } else {
            await RIS.saveCompiledPdf(study.id, result.blob, result.filename);
            RIS.showToast(`تم حفظ الملف في أرشيف المريض: ${result.filename}`, 'success', 4500);
            await loadFolderPatientHistory(study.patient_id);
          }
        } catch (err) {
          RIS.showToast(err.message || 'تعذر إنشاء ملف PDF الموحد', 'error');
        } finally {
          els.folderPrintUnifiedBtn.disabled = false;
          els.folderPrintUnifiedBtn.textContent = originalLabel;
        }
      }
    });
  });

  els.folderDownloadPdfBtn?.addEventListener('click', async () => {
    const studyId = state.activeFolderStudyId;
    if (!studyId) return;
    let study = state.studiesMap.get(String(studyId));
    try {
      const fresh = await RIS.apiFetch(`/api/studies/${studyId}`);
      state.studiesMap.set(String(fresh.id), fresh);
      study = fresh;
    } catch (_) {}
    if (!study) return;
    if (study.status === 'completed' && study.comprehensive_pdf_url) { RIS.openApprovedPrint(study); return; }
    RIS.openPrintExportModal({
      title: 'تصدير / طباعة ملف الحالة الموحد',
      studies: [study],
      defaultContent: 'all',
      onConfirm: async ({ content, action }) => {
        els.folderDownloadPdfBtn.disabled = true;
        try {
          const result = await RIS.compileCasePdf(study, {
            content,
            images: state.activeFolderImages,
            documents: state.activeFolderDocuments
          });
          if (action === 'print') {
            RIS.openPdfBlob(result.blob, result.filename);
            RIS.showToast(`تم فتح ملف PDF الموحّد (${result.pageCount} صفحة) للطباعة`, 'success', 4500);
          } else {
            await RIS.saveCompiledPdf(study.id, result.blob, result.filename);
            RIS.showToast(`تم حفظ ملف الحالة في أرشيف المريض: ${result.filename} — جاهز للإرسال على واتساب`, 'success', 5000);
            await loadFolderPatientHistory(study.patient_id);
          }
        } catch (err) {
          RIS.showToast(err.message || 'تعذر إنشاء ملف PDF المجمّع', 'error');
        } finally {
          els.folderDownloadPdfBtn.disabled = false;
        }
      }
    });
  });

  els.folderWhatsappLink?.addEventListener('click', () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study) return;
    openWhatsAppForStudy(study);
  });

  els.folderNotifyDoctorBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study) return;
    await handleSendToDoctor(study, els.folderNotifyDoctorBtn);
  });

  els.folderSaveQuickPhoneBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    const phoneVal = els.folderQuickPhoneInput.value.trim();
    if (!study || !phoneVal) {
      RIS.showToast('أدخل رقم هاتف المريض أولاً', 'warning');
      return;
    }
    els.folderSaveQuickPhoneBtn.disabled = true;
    try {
      await RIS.apiFetch(`/api/patients/${study.patient_id}`, {
        method: 'PUT',
        body: {
          full_name: study.full_name,
          age: study.age,
          gender: study.gender,
          phone: phoneVal,
          referring_doctor: study.referring_doctor || ''
        }
      });
      study.phone = phoneVal;
      syncFolderModalHeader(study);
      RIS.showToast('تم حفظ رقم الهاتف وتفعيل رابط واتساب بنجاح', 'success');
      await loadStudies(true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.folderSaveQuickPhoneBtn.disabled = false;
    }
  });

  async function handleFolderFileUpload(fileList) {
    const studyId = state.activeFolderStudyId;
    if (!studyId || !fileList || !fileList.length) return;

    els.folderUploadProgressWrap.classList.remove('hidden');
    els.folderUploadProgressBar.style.width = '0%';
    els.folderUploadProgressPct.textContent = '0%';
    els.folderUploadProgressLabel.textContent = `جاري رفع ${fileList.length} ملف (صور / PDF) إلى مجلد الحالة...`;

    try {
      const result = await RIS.uploadStudyImagesWithProgress(studyId, fileList, (pct) => {
        els.folderUploadProgressBar.style.width = `${pct}%`;
        els.folderUploadProgressPct.textContent = `${pct}%`;
      });
      renderFolderImages(result.images || [], Array.isArray(result.documents) ? result.documents : undefined);
      RIS.showToast(
        result.message || `تم رفع ${(result.uploaded || []).length} ملف وحفظه في ملف الحالة`,
        'success',
        4000
      );
      await loadStudies(true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.folderFileInput.value = '';
      setTimeout(() => {
        els.folderUploadProgressWrap.classList.add('hidden');
      }, 900);
    }
  }

  els.folderPickFilesBtn?.addEventListener('click', () => els.folderFileInput.click());
  els.folderDropzone?.addEventListener('click', () => els.folderFileInput.click());
  els.folderFileInput?.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) {
      handleFolderFileUpload(e.target.files);
    }
  });

  ['dragenter', 'dragover'].forEach((evName) => {
    els.folderDropzone?.addEventListener(evName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      els.folderDropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evName) => {
    els.folderDropzone?.addEventListener(evName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      els.folderDropzone.classList.remove('is-dragover');
    });
  });

  els.folderDropzone?.addEventListener('drop', (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      handleFolderFileUpload(files);
    }
  });

  async function handleFolderGalleryClick(e) {
    const openBtn = e.target.closest('button[data-img-open]');
    if (openBtn) {
      const idx = Number(openBtn.dataset.imgOpen) || 0;
      RIS.openImageLightbox(state.activeFolderImages, idx);
      return;
    }
    const delBtn = e.target.closest('button[data-img-delete]');
    if (delBtn && state.activeFolderStudyId) {
      const filename = delBtn.dataset.imgDelete;
      const isPdf = delBtn.dataset.kind === 'pdf';
      const ok = await RIS.showConfirmModal({
        title: isPdf ? 'حذف ملف PDF من المجلد' : 'حذف صورة من المجلد',
        message: `هل تريد حذف ${isPdf ? 'الملف' : 'الصورة'} "${filename}" نهائياً من مجلد هذا المريض؟`,
        confirmLabel: isPdf ? 'حذف الملف' : 'حذف الصورة',
        dangerous: true
      });
      if (!ok) return;
      const studyId = state.activeFolderStudyId;
      const doDelete = async pin => {
        const res = await RIS.apiFetch(`/api/studies/${studyId}/images/${encodeURIComponent(filename)}`, {
          method: 'DELETE', body: pin ? {manager_pin:pin} : {}
        });
        if (String(state.activeFolderStudyId) === String(studyId)) renderFolderImages(res.images || [], res.documents);
        RIS.showToast(isPdf ? 'تم حذف ملف PDF من مجلد الحالة' : 'تم حذف الصورة من المجلد الموحد', 'success');
        await loadStudies(true);
      };
      try { await doDelete(); }
      catch (err) {
        if (err.status === 403 && err.code === 'MANAGER_PIN_REQUIRED') openManagerPinPrompt('حذف المرفق يتطلب رمز المدير.', doDelete);
        else RIS.showToast(err.message, 'error');
      }
    }
  }
  els.folderImagesGrid?.addEventListener('click', handleFolderGalleryClick);
  els.folderDocumentsList?.addEventListener('click', handleFolderGalleryClick);

  // ── Prior Studies Archive (Pro Add-on) listeners ──
  els.priorPickFilesBtn?.addEventListener('click', () => els.priorFileInput.click());
  els.priorDropzone?.addEventListener('click', () => els.priorFileInput.click());
  els.priorFileInput?.addEventListener('change', (e) => {
    void uploadPriorAttachments(e.target.files);
  });
  ['dragenter', 'dragover'].forEach((evName) => {
    els.priorDropzone?.addEventListener(evName, (e) => {
      e.preventDefault();
      els.priorDropzone.classList.add('border-teal-500', 'bg-teal-50');
    });
  });
  ['dragleave', 'drop'].forEach((evName) => {
    els.priorDropzone?.addEventListener(evName, (e) => {
      e.preventDefault();
      els.priorDropzone.classList.remove('border-teal-500', 'bg-teal-50');
    });
  });
  els.priorDropzone?.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      void uploadPriorAttachments(e.dataTransfer.files);
    }
  });
  els.priorAttachmentsList?.addEventListener('click', (e) => {
    const deleteBtn = e.target.closest('[data-prior-att-delete]');
    if (deleteBtn) {
      void deletePriorAttachment(deleteBtn.getAttribute('data-prior-att-delete'));
      return;
    }
    const openBtn = e.target.closest('[data-prior-att-open]');
    if (openBtn) openPriorAttachment(openBtn.getAttribute('data-prior-att-open'));
  });
  els.priorMobileQrBtn?.addEventListener('click', () => void openPriorMobileQrModal());
  els.priorMobileQrCloseBtn?.addEventListener('click', closePriorMobileQrModal);
  els.priorMobileQrModal?.addEventListener('click', (e) => {
    if (e.target === els.priorMobileQrModal) closePriorMobileQrModal();
  });
  els.priorProLockedBtn?.addEventListener('click', () => {
    RIS.openProFeatureModal('prior_studies_archive');
  });

  // ─── Referring Doctor Auto-Complete (fills phone from saved contacts) ───
  let referringDoctorList = [];
  let referringDoctorLoaded = false;

  async function loadReferringDoctorSuggestions() {
    if (referringDoctorLoaded) return;
    try {
      const rows = await RIS.apiFetch('/api/referring-doctors');
      referringDoctorList = Array.isArray(rows) ? rows : [];
      referringDoctorLoaded = true;
      if (els.referringDoctorSuggestions) {
        els.referringDoctorSuggestions.innerHTML = referringDoctorList
          .map((d) => `<option value="${RIS.escapeHtml(d.doctor_name)}">${RIS.escapeHtml(d.whatsapp_phone || '')}</option>`)
          .join('');
      }
    } catch (_) { /* autocomplete is non-critical */ }
  }

  function syncReferringDoctorPhone() {
    const name = String(els.referringDoctor.value || '').trim();
    if (!name) {
      if (els.referringDoctorHint) els.referringDoctorHint.textContent = '';
      return;
    }
    const match = referringDoctorList.find((d) => String(d.doctor_name).toLowerCase() === name.toLowerCase());
    if (match && match.whatsapp_phone) {
      els.referringDoctorPhone.value = match.whatsapp_phone;
      if (els.referringDoctorHint) {
        els.referringDoctorHint.textContent = `رقم واتساب محفوظ تلقائياً: ${RIS.formatWhatsAppPhone(match.whatsapp_phone)}`;
      }
    } else {
      if (els.referringDoctorHint) {
        els.referringDoctorHint.textContent = referringDoctorList.length
          ? 'اسم طبيب جديد — سيُحفظ تلقائياً عند تسجيل الحالة.'
          : 'اكتب اسم الطبيب — سيُحفظ تلقائياً عند تسجيل الحالة.';
      }
    }
  }

  els.referringDoctor?.addEventListener('focus', loadReferringDoctorSuggestions);
  els.referringDoctor?.addEventListener('input', syncReferringDoctorPhone);
  els.referringDoctor?.addEventListener('change', syncReferringDoctorPhone);
  els.referringDoctor?.addEventListener('blur', () => {
    loadReferringDoctorSuggestions().then(syncReferringDoctorPhone);
  });

  // Auto-format Egyptian phone numbers (patient + referring doctor) to 201xxxxxxxxx.
  [els.phone, els.referringDoctorPhone, els.folderRefDocPhoneInput, els.folderQuickPhoneInput].forEach((input) => {
    if (!input) return;
    input.addEventListener('input', () => formatEgyptianPhoneLive(input));
    input.addEventListener('blur', () => formatEgyptianPhoneLive(input));
  });

  // ─── WhatsApp to the Referring Doctor ───────────────────────────────────
  // Numbers are stored server-side once per doctor name (referring_doctor_contacts).

  const referringPhoneCache = new Map();

  async function getReferringDoctorPhone(doctorName) {
    const key = String(doctorName || '').trim().toLowerCase();
    if (!key) return '';
    if (referringPhoneCache.has(key)) return referringPhoneCache.get(key);
    const row = await RIS.apiFetch(`/api/referring-doctor-contacts?name=${encodeURIComponent(String(doctorName).trim())}`);
    const phone = (row && row.whatsapp_phone) || '';
    referringPhoneCache.set(key, phone);
    return phone;
  }

  async function saveReferringDoctorPhone(doctorName, phone) {
    const row = await RIS.apiFetch('/api/referring-doctor-contacts', {
      method: 'PUT',
      body: { doctor_name: String(doctorName).trim(), whatsapp_phone: phone }
    });
    referringPhoneCache.set(String(doctorName).trim().toLowerCase(), (row && row.whatsapp_phone) || phone);
    return row;
  }

  // Time of a sharing/chat-opening attempt; never proof of delivery.
  function formatWaSentTime(isoString) {
    if (!isoString) return '';
    const normalized = String(isoString).includes('T') ? String(isoString) : String(isoString).replace(' ', 'T') + 'Z';
    const dt = new Date(normalized);
    if (Number.isNaN(dt.getTime())) return String(isoString);
    return dt.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  }

  // Live-format Egyptian phone numbers to the international form 201xxxxxxxxx.
  // Strips spaces/dashes while typing and normalizes the country code once the
  // number is complete, so the field always shows the ready-to-send format.
  function formatEgyptianPhoneLive(input) {
    if (!input) return;
    const digits = String(input.value || '').replace(/\D/g, '');
    if (!digits) return;
    const full = RIS.formatWhatsAppPhone(digits);
    // Apply the full international form only once we have a complete Egyptian mobile.
    if (full && /^\d{13}$/.test(full) && full.startsWith('201')) {
      input.value = full;
    } else {
      // While typing, just strip non-digits (keep raw digits, no country code yet).
      input.value = digits;
    }
  }

  // Folder modal inline panel
  function syncFolderReferringDoctor(study) {
    const doctor = String((study && study.referring_doctor) || '').trim();
    els.folderRefDocName.textContent = doctor || 'غير مسجل';
    els.folderRefDocPhoneInput.value = '';
    els.folderRefDocPhoneInput.disabled = !doctor;
    els.folderRefDocSaveBtn.disabled = !doctor;
    els.folderRefDocWaBtn.disabled = !doctor;
    els.folderRefDocHint.textContent = doctor
      ? 'أدخل رقم واتساب الطبيب مرة واحدة ليُحفظ تلقائياً لكل حالاته القادمة.'
      : 'لم يُسجل اسم طبيب معالج لهذه الحالة — أضفه من بيانات التسجيل أولاً.';
    if (!doctor) return;
    const studyId = study.id;
    getReferringDoctorPhone(doctor).then((phone) => {
      if (String(state.activeFolderStudyId) !== String(studyId)) return;
      els.folderRefDocPhoneInput.value = phone || '';
      if (phone) els.folderRefDocHint.textContent = `الرقم المحفوظ: ${RIS.formatWhatsAppPhone(phone)}`;
    }).catch(() => {});
  }

  els.folderRefDocSaveBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study || !study.referring_doctor) return;
    const phone = els.folderRefDocPhoneInput.value.trim();
    if (!RIS.formatWhatsAppPhone(phone)) {
      RIS.showToast('أدخل رقم واتساب صحيح للطبيب المعالج', 'warning');
      els.folderRefDocPhoneInput.focus();
      return;
    }
    els.folderRefDocSaveBtn.disabled = true;
    try {
      await saveReferringDoctorPhone(study.referring_doctor, phone);
      els.folderRefDocHint.textContent = `الرقم المحفوظ: ${RIS.formatWhatsAppPhone(phone)}`;
      RIS.showToast(`تم حفظ رقم واتساب ${study.referring_doctor}`, 'success');
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.folderRefDocSaveBtn.disabled = false;
    }
  });

  els.folderRefDocWaBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.activeFolderStudyId));
    if (!study || !study.referring_doctor) return;
    const phone = els.folderRefDocPhoneInput.value.trim();
    els.folderRefDocWaBtn.disabled = true;
    try {
      if (phone && RIS.formatWhatsAppPhone(referringPhoneCache.get(String(study.referring_doctor).trim().toLowerCase()) || '') !== RIS.formatWhatsAppPhone(phone)) {
        await saveReferringDoctorPhone(study.referring_doctor, phone);
      }
      await openReferringDoctorWaModal(study);
    } catch (error) { RIS.showToast(error.message, 'warning'); }
    finally { els.folderRefDocWaBtn.disabled = false; }
  });

  // All entry points use the same archive-first sharing dialog.
  function openReferringDoctorWaModal(study) {
    if (!study) return;
    return RIS.openApprovedRecipientModal(study, { initialRecipient:'doctor', onRecorded: () => loadStudies(true) });
  }

  // ─── Detect Preferred LAN Origin for WhatsApp Share Links ───────────────

  async function detectNetworkOrigin() {
    try {
      const info = await RIS.apiFetch('/api/network-info');
      const host = window.location.hostname;
      const isLocal = host === 'localhost' || host === '127.0.0.1';
      if (!isLocal) return;
      // When opened on the server itself, prefer the configured HTTPS proxy
      // origin. A loopback-only backend still reports interface addresses
      // for diagnostics; never turn those into invented, unreachable HTTP
      // links. Direct links are considered only when the server confirms it
      // is actually listening on that interface (the signed LAN exception).
      if (typeof info.public_origin === 'string' && /^https:\/\//i.test(info.public_origin)) {
        state.preferredBaseOrigin = info.public_origin.replace(/\/+$/, '');
        return;
      }
      const direct = Array.isArray(info.lan_addresses)
        ? info.lan_addresses.find((item) => item && item.listening === true && item.reception_url)
        : null;
      if (direct) {
        try {
          const url = new URL(String(direct.reception_url));
          if (url.protocol === 'http:' || url.protocol === 'https:') state.preferredBaseOrigin = url.origin;
        } catch (_) {}
      }
    } catch (_) {}
  }

  // ─── Real-Time Server-Sent Events Sync ──────────────────────────────────

  function initRealtimeSync() {
    RIS.subscribeRealtime({
      onConnected: () => {
        els.lastRefreshLabel.textContent = 'مزامنة فورية مباشرة عبر الشبكة';
      },
      onStudyCreated: async () => {
        await Promise.all([loadStudies(true), loadStats()]);
      },
      onStudyUpdated: async (data) => {
        await Promise.all([loadStudies(true), loadStats()]);
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) syncFolderModalHeader(fresh);
        }
      },
      onStudyDeleted: async (data) => {
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          closeStudyFolderModal();
        }
        await Promise.all([loadStudies(true), loadStats()]);
      },
      onApprovalNew: () => loadStudies(true),
      onApprovalResolved: () => loadStudies(true),
      onExpenseCreated: async () => {
        await Promise.all([loadStats(), loadTodayExpenses()]);
      },
      onExpenseDeleted: async () => {
        await Promise.all([loadStats(), loadTodayExpenses()]);
      },
      onImagesUpdated: async (data) => {
        await loadStudies(true);
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          await loadFolderImages(data.study_id, true);
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) syncFolderModalHeader(fresh);
        }
        if (data && data.action === 'upload' && data.full_name) {
          RIS.showToast(`تمت إضافة صور جديدة (${data.image_count} إجمالي) في مجلد ${data.full_name}`, 'info', 3500);
        }
      },
      onSentToDoctor: async (data) => {
        await Promise.all([loadStudies(true), loadStats()]);
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) syncFolderModalHeader(fresh);
        }
      },
      onReadyForReview: async (data) => {
        await Promise.all([loadStudies(true), loadStats()]);
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) syncFolderModalHeader(fresh);
        }
      },
      onPacsImagesReady: async (data) => {
        if (window.RISFacilityMode && !window.RISFacilityMode.isPacsAllowed(null, data)) return;
        await Promise.all([loadStudies(true), loadStats()]);
        if (data && String(data.study_id) === String(state.activeFolderStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) syncFolderModalHeader(fresh);
        }
        if (data && data.full_name) {
          RIS.showToast(`وصلت صور الفحص من PACS (Images Ready) للمريض ${data.full_name}`, 'info', 4000);
        }
      },
      onReportCompleted: async (data) => {
        await Promise.all([loadStudies(true), loadStats()]);
        if (data && data.study_id) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) {
            if (String(data.study_id) === String(state.activeFolderStudyId)) syncFolderModalHeader(fresh);
            if (fresh.approved_pdf_revision) showReportApprovedAlert(fresh);
          }
        }
      },
      onApprovedPdfReady: async (data) => {
        try {
          const study = await RIS.apiFetch(`/api/studies/${data.study_id}`);
          state.studiesMap.set(String(study.id), study);
          if (String(study.id) === String(state.activeFolderStudyId)) syncFolderModalHeader(study);
          if (study.approved_pdf_url && study.approved_pdf_revision === data.revision) {
            showReportApprovedAlert(study);
          }
        } catch (error) {
          RIS.showToast(error.message, 'warning');
        }
      },
      onPatientArchiveUpdated: (data) => {
        if (String(state.activeFolderPatient?.id) === String(data.patient_id)) {
          void loadFolderArchives(data.patient_id);
        }
      },
      onSettingsUpdated: (data) => {
        if (RIS.facilityMode) RIS.facilityMode.applyReceptionModeUI(document, data || RIS.getCenterSettings());
        loadQuickPresets(true);
        renderStudiesTable();
        if (state.activeFolderStudyId) {
          const fresh = state.studiesMap.get(String(state.activeFolderStudyId));
          if (fresh) syncFolderModalHeader(fresh);
        }
      },
      onPresetsUpdated: () => {
        loadQuickPresets(true);
      },
      onPhysioUpdated: () => {
        loadPhysioPackages(true);
        loadReceptionDebts(true);
        loadStudies(true);
        loadStats(true);
      },
      onFinanceUpdated: () => {
        loadReceptionDebts(true);
        loadPhysioPackages(true);
        loadStudies(true);
        loadStats(true);
      }
    });
  }

  // ─── Reception Sub-Navigation, Contracted Entities, Physio Packages & Debts ──

  const recExtraState = {
    activeTab: 'worklist',
    entities: [],
    packages: [],
    openDebts: [],
    activeCollectTarget: null,
    pendingDeliveryCallback: null,
    pendingDeliveryStudy: null,
    pkgPatientTimer: null
  };

  function switchReceptionTab(tabName) {
    recExtraState.activeTab = tabName || 'worklist';
    document.getElementById('receptionWorklistSection')?.classList.toggle('hidden', recExtraState.activeTab !== 'worklist');
    document.getElementById('receptionPhysioPackagesSection')?.classList.toggle('hidden', recExtraState.activeTab !== 'packages');
    document.getElementById('receptionDebtsSection')?.classList.toggle('hidden', recExtraState.activeTab !== 'debts');

    document.querySelectorAll('#receptionSubNav .rec-tab-btn').forEach((btn) => {
      const active = btn.dataset.recTab === recExtraState.activeTab;
      btn.classList.toggle('bg-[#0B1F3A]', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('shadow-sm', active);
      btn.classList.toggle('text-slate-700', !active);
      btn.classList.toggle('hover:bg-slate-100', !active);
    });

    if (recExtraState.activeTab === 'packages') loadPhysioPackages(true);
    if (recExtraState.activeTab === 'debts') loadReceptionDebts(true);
  }

  document.getElementById('receptionSubNav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.rec-tab-btn');
    if (btn) switchReceptionTab(btn.dataset.recTab);
  });

  async function loadContractedEntities() {
    try {
      const res = await RIS.apiFetch('/api/contracted-entities?active_only=1');
      recExtraState.entities = Array.isArray(res?.entities) ? res.entities : (Array.isArray(res) ? res : []);
      const typeLabels = { company: 'شركة / تأمين', syndicate: 'نقابة', doctor: 'طبيب متعاقد' };
      const optionsHtml = recExtraState.entities.map((ent) =>
        `<option value="${ent.id}">${RIS.escapeHtml(ent.name)} (${RIS.escapeHtml(typeLabels[ent.entity_type] || ent.entity_type)})</option>`
      ).join('');
      ['contracted_entity_id', 'rc_contracted_entity_id', 'pkg_contracted_entity_id'].forEach((id) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const prev = sel.value;
        sel.innerHTML = `<option value="">-- اختر الجهة المتعاقدة --</option>${optionsHtml}`;
        if (prev) sel.value = prev;
      });
      const filterSel = document.getElementById('recDebtEntityFilter');
      if (filterSel) {
        const prev = filterSel.value;
        filterSel.innerHTML = `<option value="">جميع الجهات المتعاقدة</option>${optionsHtml}`;
        if (prev) filterSel.value = prev;
      }
    } catch (_) {}
  }

  // Physio Packages Create & Wallet Check-In
  function updatePkgRemainingDisplay() {
    const total = Math.max(0, Number(document.getElementById('pkg_total_amount')?.value) || 0);
    const paid = Math.max(0, Number(document.getElementById('pkg_paid_amount')?.value) || 0);
    const rem = Math.max(0, Math.round((total - paid) * 100) / 100);
    const disp = document.getElementById('pkg_remaining_display');
    if (disp) {
      disp.value = RIS.formatCurrency(rem);
      disp.className = rem > 0
        ? 'atelier-input font-mono font-bold text-rose-700 bg-rose-50 border-rose-200'
        : 'atelier-input font-mono font-bold text-emerald-700 bg-emerald-50 border-emerald-200';
    }
  }

  document.getElementById('pkg_total_amount')?.addEventListener('input', updatePkgRemainingDisplay);
  document.getElementById('pkg_paid_amount')?.addEventListener('input', updatePkgRemainingDisplay);
  document.getElementById('pkg_debtor_type')?.addEventListener('change', (e) => {
    const isEntity = e.target.value === 'entity';
    document.getElementById('pkgEntitySelectWrap')?.classList.toggle('hidden', !isEntity);
    const sel = document.getElementById('pkg_contracted_entity_id');
    if (sel) sel.required = isEntity;
  });

  document.getElementById('physioPackageCreateForm')?.addEventListener('click', (e) => {
    const qBtn = e.target.closest('[data-pkg-quick]');
    if (!qBtn) return;
    const [cnt, label] = String(qBtn.dataset.pkgQuick || '').split('|');
    const cntInput = document.getElementById('pkg_total_sessions');
    const nameInput = document.getElementById('pkg_package_name');
    if (cntInput && cnt) cntInput.value = cnt;
    if (nameInput && label) nameInput.value = label;
  });

  function resetPkgForm() {
    const form = document.getElementById('physioPackageCreateForm');
    form?.reset();
    const pid = document.getElementById('pkg_patient_id');
    const fn = document.getElementById('pkg_full_name');
    if (pid) pid.value = '';
    if (fn) fn.readOnly = false;
    document.getElementById('pkgSelectedPatientBanner')?.classList.add('hidden');
    document.getElementById('pkgEntitySelectWrap')?.classList.add('hidden');
    document.getElementById('pkgPatientAutocomplete')?.classList.add('hidden');
    updatePkgRemainingDisplay();
  }

  document.getElementById('resetPkgFormBtn')?.addEventListener('click', resetPkgForm);
  document.getElementById('pkgClearPatientBtn')?.addEventListener('click', resetPkgForm);

  document.getElementById('pkg_full_name')?.addEventListener('input', (e) => {
    if (document.getElementById('pkg_patient_id')?.value) return;
    const q = e.target.value.trim();
    const box = document.getElementById('pkgPatientAutocomplete');
    clearTimeout(recExtraState.pkgPatientTimer);
    if (q.length < 2) {
      box?.classList.add('hidden');
      return;
    }
    recExtraState.pkgPatientTimer = setTimeout(async () => {
      try {
        const list = await RIS.apiFetch(`/api/patients?q=${encodeURIComponent(q)}`);
        if (!Array.isArray(list) || !list.length || !box) {
          box?.classList.add('hidden');
          return;
        }
        box.innerHTML = list.slice(0, 6).map((p) => `
          <button type="button" data-pkg-pick-pat="${p.id}" data-pkg-pat-name="${RIS.escapeHtml(p.full_name)}" data-pkg-pat-code="${RIS.escapeHtml(p.patient_code)}" data-pkg-pat-phone="${RIS.escapeHtml(p.phone || '')}" class="w-full text-right px-3 py-2 hover:bg-teal-50 flex items-center justify-between gap-2">
            <span><strong class="font-mono text-teal-800">ID ${RIS.escapeHtml(p.patient_code)}</strong> · ${RIS.escapeHtml(p.full_name)}</span>
            <span class="font-mono text-slate-500">${RIS.escapeHtml(p.phone || '')}</span>
          </button>
        `).join('');
        box.classList.remove('hidden');
      } catch (_) {}
    }, 200);
  });

  document.getElementById('pkgPatientAutocomplete')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pkg-pick-pat]');
    if (!btn) return;
    document.getElementById('pkg_patient_id').value = btn.dataset.pkgPickPat;
    const fn = document.getElementById('pkg_full_name');
    fn.value = btn.dataset.pkgPatName || '';
    fn.readOnly = true;
    document.getElementById('pkg_phone').value = btn.dataset.pkgPatPhone || '';
    const banner = document.getElementById('pkgSelectedPatientBanner');
    const txt = document.getElementById('pkgSelectedPatientText');
    if (txt) txt.textContent = `مربوط بملف: ${btn.dataset.pkgPatName} (ID ${btn.dataset.pkgPatCode})`;
    banner?.classList.remove('hidden');
    document.getElementById('pkgPatientAutocomplete')?.classList.add('hidden');
  });

  document.getElementById('physioPackageCreateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('pkgSubmitBtn');
    const debtorType = document.getElementById('pkg_debtor_type')?.value || 'patient';
    const entityRaw = document.getElementById('pkg_contracted_entity_id')?.value || '';
    if (submitBtn) submitBtn.disabled = true;
    try {
      const createdRes = await RIS.apiFetch('/api/physio/packages', {
        method: 'POST',
        body: {
          patient_id: document.getElementById('pkg_patient_id')?.value || undefined,
          full_name: document.getElementById('pkg_full_name')?.value?.trim(),
          phone: document.getElementById('pkg_phone')?.value?.trim(),
          package_name: document.getElementById('pkg_package_name')?.value?.trim(),
          total_sessions: Number(document.getElementById('pkg_total_sessions')?.value) || 12,
          total_amount: Number(document.getElementById('pkg_total_amount')?.value) || 0,
          paid_amount: Number(document.getElementById('pkg_paid_amount')?.value) || 0,
          payment_method: document.getElementById('pkg_payment_method')?.value || 'Cash',
          debtor_type: debtorType,
          contracted_entity_id: debtorType === 'entity' && entityRaw ? Number(entityRaw) : null,
          diagnosis_notes: document.getElementById('pkg_diagnosis')?.value?.trim() || ''
        }
      });
      const pkg = createdRes.package || createdRes;
      RIS.showToast(`تم فتح باقة ${pkg.package_code} للمريض ${pkg.full_name} بنجاح`, 'success');
      resetPkgForm();
      await Promise.all([loadPhysioPackages(true), loadReceptionDebts(true), loadStats(true)]);
      if (createdRes.receipt && Number(pkg.paid_amount) > 0) {
        RIS.previewInstallmentReceipt({
          ...createdRes.receipt,
          patient_name: pkg.full_name,
          patient_code: pkg.patient_code,
          ref_code: pkg.package_code,
          service_name: pkg.package_name,
          total_amount: pkg.total_amount,
          paid_amount_after: pkg.paid_amount,
          remaining_amount_after: pkg.remaining_amount
        });
      }
    } catch (err) {
      RIS.showToast(err.message || 'تعذر إنشاء الباقة', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  async function loadPhysioPackages(silent = true) {
    try {
      const status = document.getElementById('pkgStatusFilter')?.value || 'active';
      const q = document.getElementById('pkgSearchInput')?.value?.trim() || '';
      const params = new URLSearchParams();
      if (status && status !== 'all') params.set('status', status);
      if (q) params.set('q', q);
      const res = await RIS.apiFetch(`/api/physio/packages?${params.toString()}`);
      const rows = Array.isArray(res?.packages) ? res.packages : (Array.isArray(res) ? res : []);
      recExtraState.packages = rows;
      const badge = document.getElementById('receptionPackagesCountBadge');
      if (badge) badge.textContent = String(recExtraState.packages.filter((p) => p.status === 'active').length);
      renderPhysioPackages();
    } catch (err) {
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  function renderPhysioPackages() {
    const wrap = document.getElementById('physioPackagesListWrap');
    if (!wrap) return;
    const list = recExtraState.packages;
    if (!list.length) {
      wrap.innerHTML = `<div class="py-12 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">لا توجد باقات جلسات مطابقة حالياً</div>`;
      return;
    }
    wrap.innerHTML = list.map((p) => {
      const totalS = Math.max(1, Number(p.total_sessions) || 1);
      const usedS = Math.min(totalS, Number(p.used_sessions) || 0);
      const remS = Math.max(0, Number(p.remaining_sessions) || 0);
      const pct = Math.min(100, Math.round((usedS / totalS) * 100));
      const remMoney = Math.max(0, Number(p.remaining_amount) || 0);
      const canCheckIn = p.status === 'active' && remS > 0;
      const diagNote = p.diagnosis_notes || p.diagnosis || '';

      return `
        <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-mono text-xs font-extrabold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">${RIS.escapeHtml(p.package_code)}</span>
                <span class="font-bold text-[#0B1F3A] text-sm">${RIS.escapeHtml(p.full_name)}</span>
                <span class="font-mono text-xs text-slate-500">ID ${RIS.escapeHtml(p.patient_code || '')}</span>
                ${p.contracted_entity_name ? `<span class="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10.5px] font-bold text-amber-900">جهة: ${RIS.escapeHtml(p.contracted_entity_name)}</span>` : ''}
              </div>
              <div class="text-xs font-semibold text-slate-700 mt-1">${RIS.escapeHtml(p.package_name)}${diagNote ? ` · <span class="text-slate-500 font-normal">${RIS.escapeHtml(diagNote)}</span>` : ''}</div>
            </div>
            <div class="flex items-center gap-2">
              ${remMoney > 0
                ? `<button type="button" data-pkg-collect="${p.id}" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold">متبقي: ${RIS.escapeHtml(RIS.formatCurrency(remMoney))} · تحصيل</button>`
                : `<span class="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">خالص مالياً ✓</span>`}
              <button type="button" data-pkg-checkin="${p.id}" ${canCheckIn ? '' : 'disabled'} class="btn-atelier-primary px-3.5 py-1.5 text-xs font-extrabold disabled:opacity-40 disabled:cursor-not-allowed">
                ${canCheckIn ? '✓ تسجيل حضور جلسة اليوم' : 'اكتملت الجلسات'}
              </button>
            </div>
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px] font-bold">
              <span class="text-slate-700">تقدم الجلسات: حضر ${usedS} من ${totalS} جلسة (المتبقي: <strong class="text-teal-700">${remS}</strong> جلسة)</span>
              <span class="font-mono text-slate-500">إجمالي ${RIS.escapeHtml(RIS.formatCurrency(p.total_amount))} · مدفوع ${RIS.escapeHtml(RIS.formatCurrency(p.paid_amount))}</span>
            </div>
            <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full bg-teal-600 rounded-full transition-all" style="width:${pct}%"></div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  document.getElementById('pkgStatusFilter')?.addEventListener('change', () => loadPhysioPackages(false));
  document.getElementById('pkgSearchInput')?.addEventListener('input', () => loadPhysioPackages(true));

  document.getElementById('physioPackagesListWrap')?.addEventListener('click', async (e) => {
    const checkBtn = e.target.closest('button[data-pkg-checkin]');
    if (checkBtn) {
      const pkgId = checkBtn.dataset.pkgCheckin;
      checkBtn.disabled = true;
      try {
        const res = await RIS.apiFetch(`/api/physio/packages/${pkgId}/check-in`, { method: 'POST', body: {} });
        const uPkg = res.package || {};
        RIS.showToast(`تم تسجيل حضور الجلسة (${uPkg.used_sessions}/${uPkg.total_sessions}) وإدراج المريض بقائمة الأخصائي`, 'success', 4500);
        await Promise.all([loadPhysioPackages(true), loadStudies(true), loadStats(true)]);
      } catch (err) {
        RIS.showToast(err.message || 'تعذر تسجيل حضور الجلسة', 'error');
        checkBtn.disabled = false;
      }
      return;
    }

    const collectBtn = e.target.closest('button[data-pkg-collect]');
    if (collectBtn) {
      const pkg = recExtraState.packages.find((x) => String(x.id) === String(collectBtn.dataset.pkgCollect));
      if (pkg) {
        openDebtCollectModal({
          recordType: 'package',
          id: pkg.id,
          title: `${pkg.full_name} · ${pkg.package_code} — ${pkg.package_name}`,
          totalAmount: Number(pkg.total_amount) || 0,
          paidAmount: Number(pkg.paid_amount) || 0,
          remainingAmount: Number(pkg.remaining_amount) || 0
        });
      }
    }
  });

  // Unified Open Debts & Installment Collection
  async function loadReceptionDebts(silent = true) {
    try {
      const dType = document.getElementById('recDebtTypeFilter')?.value || '';
      const entId = document.getElementById('recDebtEntityFilter')?.value || '';
      const q = document.getElementById('recDebtSearchInput')?.value?.trim() || '';
      const params = new URLSearchParams();
      if (dType) params.set('debtor_type', dType);
      if (entId) params.set('contracted_entity_id', entId);
      if (q) params.set('q', q);

      const res = await RIS.apiFetch(`/api/debts/open?${params.toString()}`);
      const items = Array.isArray(res?.items) ? res.items : (Array.isArray(res) ? res : []);
      const summary = res?.summary || {};
      recExtraState.openDebts = items;

      const pTotal = Number(summary.patient_debts_total) || 0;
      const eTotal = Number(summary.entity_claims_total) || 0;
      const oCount = (Number(summary.patient_debts_count) || 0) + (Number(summary.entity_claims_count) || 0) || items.length;

      const elPT = document.getElementById('recPatientDebtsTotal');
      const elET = document.getElementById('recEntityClaimsTotal');
      const elOC = document.getElementById('recOpenDebtsCount');
      const cntBadge = document.getElementById('receptionDebtsCountBadge');
      const sumBadge = document.getElementById('recNavOpenDebtsTotal');
      if (elPT) elPT.textContent = RIS.formatCurrency(pTotal);
      if (elET) elET.textContent = RIS.formatCurrency(eTotal);
      if (elOC) elOC.textContent = String(oCount);
      if (cntBadge) cntBadge.textContent = String(oCount);
      if (sumBadge) sumBadge.textContent = RIS.formatCurrency(pTotal + eTotal);

      renderReceptionDebtsTable();
    } catch (err) {
      if (!silent) RIS.showToast(err.message || 'تعذر تحميل سجل المديونيات', 'error');
    }
  }

  function renderReceptionDebtsTable() {
    const tbody = document.getElementById('recDebtsTableBody');
    if (!tbody) return;
    const rows = recExtraState.openDebts;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="py-12 text-center text-sm text-slate-400">لا توجد مديونيات مفتوحة مطابقة لهذا الفلتر</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map((item, idx) => {
      const isPkg = (item.item_type || item.record_type) === 'package';
      const rem = Number(item.remaining_amount) || 0;
      const pName = item.patient_name || item.full_name || '—';
      const pPhone = item.patient_phone || item.phone || '';
      const srv = item.service_name || item.service_title || '—';
      return `
        <tr class="hover:bg-rose-50/25 transition-colors">
          <td class="py-3 px-3.5 whitespace-nowrap">
            <span class="px-2 py-0.5 rounded-md text-[10.5px] font-extrabold ${isPkg ? 'bg-teal-50 text-teal-800 border border-teal-200' : 'bg-slate-100 text-slate-700'}">${isPkg ? 'باقة جلسات' : 'فحص / خدمة'}</span>
            <div class="text-[11px] font-mono text-slate-500 mt-1">${RIS.escapeHtml(RIS.formatDateEn(item.created_at))}</div>
          </td>
          <td class="py-3 px-3.5">
            <div class="font-bold text-[#0B1F3A]">${RIS.escapeHtml(pName)}</div>
            <div class="text-[11px] font-mono text-slate-500">ID ${RIS.escapeHtml(item.patient_code || '—')}${pPhone ? ` · ${RIS.escapeHtml(pPhone)}` : ''}</div>
          </td>
          <td class="py-3 px-3.5">
            <div class="font-semibold text-slate-800">${RIS.escapeHtml(srv)}</div>
            <div class="text-[11px] mt-0.5">
              ${item.debtor_type === 'entity'
                ? `<span class="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-bold">جهة: ${RIS.escapeHtml(item.contracted_entity_name || 'متعاقد')}</span>`
                : `<span class="text-slate-500">ذمة مريض / أفراد (${RIS.escapeHtml(item.ref_code || '')})</span>`}
            </div>
          </td>
          <td class="py-3 px-3.5 font-mono font-semibold text-slate-700 whitespace-nowrap">${RIS.escapeHtml(RIS.formatCurrency(item.total_amount))}</td>
          <td class="py-3 px-3.5 font-mono text-emerald-700 whitespace-nowrap">${RIS.escapeHtml(RIS.formatCurrency(item.paid_amount))}</td>
          <td class="py-3 px-3.5 whitespace-nowrap">
            <span class="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 font-mono font-extrabold text-rose-700 text-xs">متبقي: ${RIS.escapeHtml(RIS.formatCurrency(rem))}</span>
          </td>
          <td class="py-3 px-3.5 whitespace-nowrap text-left">
            <div class="flex items-center justify-end gap-1.5">
              <button type="button" data-debt-collect-idx="${idx}" class="btn-atelier-primary px-3 py-1.5 text-xs font-extrabold">تحصيل دفعة</button>
              <button type="button" data-debt-wa-idx="${idx}" class="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold" title="إرسال رسالة تذكير لطيفة عبر واتساب">واتساب تذكير</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('recDebtTypeFilter')?.addEventListener('change', () => loadReceptionDebts(false));
  document.getElementById('recDebtEntityFilter')?.addEventListener('change', () => loadReceptionDebts(false));
  document.getElementById('recDebtSearchInput')?.addEventListener('input', () => loadReceptionDebts(true));
  document.getElementById('recDebtRefreshBtn')?.addEventListener('click', () => loadReceptionDebts(false));

  function sendGentleDebtWhatsAppReminder(item) {
    const rawPhone = item?.patient_phone || item?.phone || '';
    const formatted = RIS.formatWhatsAppPhone ? RIS.formatWhatsAppPhone(rawPhone) : rawPhone.replace(/\D+/g, '');
    if (!formatted) {
      RIS.showToast('لا يوجد رقم هاتف صالح مسجل لهذا المريض لإرسال رسالة واتساب', 'warning');
      return;
    }
    const cfg = RIS.getCenterSettings();
    const centerName = cfg.center_name_ar || 'المركز الطبي';
    const pName = item.patient_name || item.full_name || '';
    const service = item.service_name || item.service_title || 'الخدمة الطبية';
    const rem = RIS.formatCurrency(item.remaining_amount);
    const msg = [
      `أهلاً بحضرتك أ/ ${pName}، مع خالص تحيات أسرة *${centerName}* ونتمنى لحضرتك دوام الصحة والعافية.`,
      `نود تذكير حضرتك بلطف بوجود رصيد متبقٍ قدره *${rem}* خاص بـ (${service} — ملف رقم ${item.patient_code || ''}).`,
      `يسعدنا استقبالكم أو التواصل معنا في أي وقت يناسبكم. شكراً لثقتكم الغالية.`
    ].join('\n\n');
    window.open(`https://wa.me/${encodeURIComponent(formatted)}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  }

  document.getElementById('recDebtsTableBody')?.addEventListener('click', (e) => {
    const colBtn = e.target.closest('button[data-debt-collect-idx]');
    if (colBtn) {
      const item = recExtraState.openDebts[Number(colBtn.dataset.debtCollectIdx)];
      if (item) {
        const rType = (item.item_type || item.record_type) === 'package' ? 'package' : 'study';
        openDebtCollectModal({
          recordType: rType,
          id: item.item_id ?? item.record_id,
          title: `${item.patient_name || item.full_name || ''} · ${item.service_name || item.service_title || ''}`,
          totalAmount: Number(item.total_amount) || 0,
          paidAmount: Number(item.paid_amount) || 0,
          remainingAmount: Number(item.remaining_amount) || 0
        });
      }
      return;
    }
    const waBtn = e.target.closest('button[data-debt-wa-idx]');
    if (waBtn) {
      const item = recExtraState.openDebts[Number(waBtn.dataset.debtWaIdx)];
      if (item) sendGentleDebtWhatsAppReminder(item);
    }
  });

  function openStudyOrPackageCollectModal(study) {
    if (!study) return;
    const studyRem = Number(study.remaining_amount) || 0;
    const pkgRem = Number(study.package_remaining_amount) || 0;
    if (study.package_id && studyRem <= 0 && pkgRem > 0) {
      openDebtCollectModal({
        recordType: 'package',
        id: study.package_id,
        title: `${study.full_name} · باقة ${study.package_code || ''} (${study.package_name || study.study_name})`,
        totalAmount: Number(study.package_total_amount) || 0,
        paidAmount: Number(study.package_paid_amount) || 0,
        remainingAmount: pkgRem
      });
      return;
    }
    openDebtCollectModal({
      recordType: 'study',
      id: study.id,
      title: `${study.full_name} · ${study.accession_number || ''} — ${study.study_name || ''}`,
      totalAmount: Number(study.total_amount ?? study.price) || 0,
      paidAmount: Number(study.paid_amount) || 0,
      remainingAmount: studyRem
    });
  }

  function updateDebtCollectHint() {
    const target = recExtraState.activeCollectTarget;
    const hintEl = document.getElementById('dcAfterCollectHint');
    const amt = Math.max(0, Number(document.getElementById('dc_amount')?.value) || 0);
    if (!target || !hintEl) return;
    const afterRem = Math.max(0, Math.round((target.remainingAmount - amt) * 100) / 100);
    hintEl.textContent = afterRem > 0
      ? `يتبقى بعد هذه الدفعة: ${RIS.formatCurrency(afterRem)} (سداد جزئي تحت الحساب)`
      : 'سيتم إقفال كامل الرصيد المتبقي على هذه المعاملة ✓';
  }

  function openDebtCollectModal(target) {
    recExtraState.activeCollectTarget = target;
    document.getElementById('dc_record_type').value = target.recordType;
    document.getElementById('dc_record_id').value = String(target.id);
    document.getElementById('debtCollectSubtitle').textContent = target.title || '';
    document.getElementById('dc_total_label').textContent = RIS.formatCurrency(target.totalAmount);
    document.getElementById('dc_paid_label').textContent = RIS.formatCurrency(target.paidAmount);
    document.getElementById('dc_remaining_label').textContent = RIS.formatCurrency(target.remainingAmount);
    const amtInput = document.getElementById('dc_amount');
    amtInput.max = String(target.remainingAmount);
    amtInput.value = String(target.remainingAmount);
    document.getElementById('dc_notes').value = '';
    updateDebtCollectHint();
    document.getElementById('debtCollectModal')?.classList.remove('hidden');
    setTimeout(() => amtInput?.select(), 40);
  }

  function closeDebtCollectModal() {
    document.getElementById('debtCollectModal')?.classList.add('hidden');
    recExtraState.activeCollectTarget = null;
  }

  document.getElementById('dc_amount')?.addEventListener('input', updateDebtCollectHint);
  document.getElementById('dcPayFullRemainingBtn')?.addEventListener('click', () => {
    if (!recExtraState.activeCollectTarget) return;
    document.getElementById('dc_amount').value = String(recExtraState.activeCollectTarget.remainingAmount);
    updateDebtCollectHint();
  });
  document.getElementById('closeDebtCollectModalBtn')?.addEventListener('click', closeDebtCollectModal);
  document.getElementById('cancelDebtCollectBtn')?.addEventListener('click', closeDebtCollectModal);
  document.getElementById('debtCollectModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'debtCollectModal') closeDebtCollectModal();
  });

  document.getElementById('debtCollectForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rType = document.getElementById('dc_record_type')?.value || 'study';
    const rId = Number(document.getElementById('dc_record_id')?.value);
    const amount = Number(document.getElementById('dc_amount')?.value);
    const paymentMethod = document.getElementById('dc_payment_method')?.value || 'Cash';
    const notes = document.getElementById('dc_notes')?.value?.trim() || '';
    const btn = document.getElementById('dcSubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const body = {
        amount,
        payment_method: paymentMethod,
        notes,
        ...(rType === 'package' ? { package_id: rId } : { study_id: rId })
      };
      const res = await RIS.apiFetch('/api/debts/collect', { method: 'POST', body });
      closeDebtCollectModal();
      RIS.showToast('تم تحصيل الدفعة وإدراجها في شيفت الخزينة المفتوح بنجاح', 'success');
      await Promise.all([loadStudies(true), loadStats(true), loadReceptionDebts(true), loadPhysioPackages(true)]);
      if (res?.receipt && RIS.previewInstallmentReceipt) {
        RIS.previewInstallmentReceipt(res.receipt);
      }
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحصيل الدفعة', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Unpaid Balance Warning / Strict Block Before Report Delivery
  function guardUnpaidStudyDelivery(study, proceedFn) {
    const rem = Number(study?.effective_remaining_amount ?? study?.remaining_amount) || 0;
    if (rem <= 0) {
      proceedFn();
      return;
    }
    const currentUser = RIS.getCurrentUser ? RIS.getCurrentUser() : null;
    const toggles = RIS.facilityMode?.getEffectiveFeatureToggles?.() || {};
    const strictlyBlocked = Boolean(toggles.block_unpaid_delivery && study?.debtor_type !== 'entity' && (!currentUser || currentUser.role !== 'admin'));
    const proceedBtn = document.getElementById('unpaidDeliveryProceedBtn');
    if (proceedBtn) proceedBtn.classList.toggle('hidden', strictlyBlocked);
    recExtraState.pendingDeliveryStudy = study;
    recExtraState.pendingDeliveryCallback = strictlyBlocked ? null : proceedFn;
    const summaryEl = document.getElementById('unpaidDeliverySummary');
    if (summaryEl) {
      summaryEl.innerHTML = `
        <div>المريض: <strong class="text-[#0B1F3A]">${RIS.escapeHtml(study.full_name || '')}</strong> · <span class="font-mono">ID ${RIS.escapeHtml(study.patient_code || '')}</span></div>
        <div>الخدمة / الفحص: <strong>${RIS.escapeHtml(study.study_name || '')}</strong></div>
        ${study.contracted_entity_name ? `<div class="text-amber-900 font-bold">جهة متعاقدة: ${RIS.escapeHtml(study.contracted_entity_name)}</div>` : ''}
        <div class="pt-1 text-sm font-extrabold text-rose-700">المبلغ المتبقي غير المسدد: ${RIS.escapeHtml(RIS.formatCurrency(rem))}</div>
        ${strictlyBlocked ? `<div class="mt-2 p-2 rounded-lg bg-rose-100 border border-rose-300 text-xs font-extrabold text-rose-900">⛔ التسليم مقفل من الإدارة لحين سداد المديونية بالكامل.</div>` : ''}
      `;
    }
    document.getElementById('unpaidDeliveryModal')?.classList.remove('hidden');
  }

  function closeUnpaidDeliveryModal() {
    document.getElementById('unpaidDeliveryModal')?.classList.add('hidden');
    recExtraState.pendingDeliveryStudy = null;
    recExtraState.pendingDeliveryCallback = null;
  }

  document.getElementById('unpaidDeliveryCancelBtn')?.addEventListener('click', closeUnpaidDeliveryModal);
  document.getElementById('unpaidDeliveryProceedBtn')?.addEventListener('click', () => {
    const fn = recExtraState.pendingDeliveryCallback;
    closeUnpaidDeliveryModal();
    if (typeof fn === 'function') fn();
  });
  document.getElementById('unpaidDeliveryCollectBtn')?.addEventListener('click', () => {
    const targetStudy = recExtraState.pendingDeliveryStudy;
    closeUnpaidDeliveryModal();
    if (targetStudy) openStudyOrPackageCollectModal(targetStudy);
  });

  window.addEventListener('ris:settings-updated', (ev) => {
    if (RIS.facilityMode) RIS.facilityMode.applyReceptionModeUI(document, (ev && ev.detail) || RIS.getCenterSettings());
  });

  window.addEventListener('ris:receipt-printed', () => {
    renderStudiesTable(state.studies);
  });

  // ─── Shift Closing (Z-Report) & Petty Cash Workflow ─────────────────────
  let latestZReport = null;

  async function loadShiftZReport() {
    try {
      const z = await RIS.apiFetch('/api/shifts/z-report');
      latestZReport = z;
      const cb = z.cash_breakdown || {};
      const sh = z.shift || {};
      document.getElementById('zReportShiftMeta').textContent = z.has_open_shift
        ? `وردية نشطة رقم #${sh.id} — الموظف: ${sh.employee_name || ''} · عدد الحركات: ${z.payments_count || 0}`
        : `لا توجد وردية مفتوحة حالياً (${sh.employee_name || ''}) — تبدأ الوردية تلقائياً مع أول حركة تحصيل`;
      document.getElementById('zrCashInitial').textContent = RIS.formatCurrency(cb.cash_initial || 0);
      document.getElementById('zrCashInstallments').textContent = RIS.formatCurrency(cb.cash_debt_installments || 0);
      document.getElementById('zrPettyCashTotal').textContent = RIS.formatCurrency(z.petty_cash_total || 0);
      document.getElementById('zrNetDrawerCash').textContent = RIS.formatCurrency(z.net_drawer_cash || 0);
      document.getElementById('zrTotalCollectionsBadge').textContent = `إجمالي التحصيل: ${RIS.formatCurrency(z.total_collections || 0)}`;

      const handedInput = document.getElementById('zr_handed_amount');
      if (handedInput && !handedInput.dataset.touched) {
        handedInput.value = String(Math.max(0, Number(z.net_drawer_cash) || 0));
      }

      const pmGrid = document.getElementById('zrPaymentMethodsGrid');
      if (pmGrid) {
        pmGrid.innerHTML = Object.entries(z.by_payment_method || {}).map(([pm, val]) => `
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div>
              <div class="font-bold text-[#0B1F3A]">${RIS.escapeHtml(RIS.paymentMethodLabel(pm))}</div>
              <div class="text-[10.5px] text-slate-500">${Number(val.count || 0)} عملية</div>
            </div>
            <div class="font-mono font-extrabold text-teal-800">${RIS.escapeHtml(RIS.formatCurrency(val.amount || 0))}</div>
          </div>
        `).join('');
      }

      const pettyList = document.getElementById('zrPettyCashList');
      if (pettyList) {
        const items = z.petty_cash_items || [];
        pettyList.innerHTML = items.length
          ? items.map((it) => `
              <div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-white border border-amber-200/80">
                <div>
                  <span class="font-bold text-[#0B1F3A]">${RIS.escapeHtml(it.category)}</span>
                  ${it.description ? ` · <span class="text-slate-600">${RIS.escapeHtml(it.description)}</span>` : ''}
                  <span class="text-[10.5px] text-slate-400"> (${RIS.escapeHtml(it.recorded_by || '')})</span>
                </div>
                <span class="font-mono font-bold text-amber-800">${RIS.escapeHtml(RIS.formatCurrency(it.amount))}</span>
              </div>
            `).join('')
          : `<div class="text-[11px] text-slate-400 py-1">لا توجد مصروفات نثرية مسجلة في هذه الوردية.</div>`;
      }

      const closeBtn = document.getElementById('zrCloseShiftSubmitBtn');
      if (closeBtn) closeBtn.disabled = !z.has_open_shift;
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل تقرير الوردية', 'error');
    }
  }

  document.getElementById('openShiftZReportModalBtn')?.addEventListener('click', () => {
    const handedInput = document.getElementById('zr_handed_amount');
    if (handedInput) delete handedInput.dataset.touched;
    document.getElementById('shiftZReportModal')?.classList.remove('hidden');
    loadShiftZReport();
  });
  document.getElementById('closeShiftZReportModalBtn')?.addEventListener('click', () => {
    document.getElementById('shiftZReportModal')?.classList.add('hidden');
  });
  document.getElementById('zr_handed_amount')?.addEventListener('input', (e) => {
    e.target.dataset.touched = '1';
  });
  document.getElementById('printShiftHandoverBtn')?.addEventListener('click', () => {
    if (latestZReport && RIS.previewShiftHandoverReceipt) {
      RIS.previewShiftHandoverReceipt(latestZReport);
    }
  });

  document.getElementById('quickPettyCashForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('pettySubmitBtn');
    const amount = Number(document.getElementById('petty_amount').value || 0);
    const category = document.getElementById('petty_category').value;
    const description = document.getElementById('petty_reason').value.trim();
    if (!(amount > 0) || !description) return;
    btn.disabled = true;
    try {
      await RIS.apiFetch('/api/daily-expenses', {
        method: 'POST',
        body: { amount, category, description, expense_kind: 'petty_cash' }
      });
      document.getElementById('petty_amount').value = '';
      document.getElementById('petty_reason').value = '';
      const handedInput = document.getElementById('zr_handed_amount');
      if (handedInput) delete handedInput.dataset.touched;
      RIS.showToast('تم خصم المصروف النثري من الدرج وتحديث صافي الوردية', 'success');
      await Promise.all([loadShiftZReport(), loadStats(true)]);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تسجيل المصروف النثري', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('handoverCloseShiftForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('zrCloseShiftSubmitBtn');
    const handed_amount = Number(document.getElementById('zr_handed_amount').value || 0);
    const manager_pin = document.getElementById('zr_manager_pin').value.trim();
    const note = document.getElementById('zr_close_note').value.trim();
    btn.disabled = true;
    try {
      const closedReport = await RIS.apiFetch('/api/shifts/handover-close', {
        method: 'POST',
        body: { handed_amount, manager_pin, note }
      });
      latestZReport = closedReport;
      document.getElementById('zr_manager_pin').value = '';
      document.getElementById('zr_close_note').value = '';
      RIS.showToast(closedReport.message || 'تم تقفيل الوردية بنجاح', 'success');
      document.getElementById('shiftZReportModal')?.classList.add('hidden');
      if (RIS.previewShiftHandoverReceipt) RIS.previewShiftHandoverReceipt(closedReport);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تقفيل الوردية', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Init with RBAC Auth Guard
  async function bootReceptionPage() {
    const user = await RIS.initAuthGuard({ allowedRoles: ['reception', 'admin'] });
    if (!user) return;
    const loadedSettings = await RIS.loadCenterSettings();
    if (RIS.facilityMode) RIS.facilityMode.applyReceptionModeUI(document, loadedSettings);
    const defaultMod = RIS.facilityMode?.getModeConfig?.(loadedSettings)?.modalities?.[0] || 'X-Ray';
    setSelectedModality(defaultMod);
    updateFinancialDisplay();
    detectNetworkOrigin();
    // Unlock the shared Web Audio context on the first user gesture so notification chimes can play,
    // and request desktop-notification permission once.
    const unlockOnGesture = () => {
      RIS.unlockAudio();
      RIS.requestNotificationPermission();
    };
    document.addEventListener('pointerdown', unlockOnGesture, { once: true });
    document.addEventListener('keydown', unlockOnGesture, { once: true });
    document.addEventListener('touchstart', unlockOnGesture, { once: true });
    await Promise.all([loadActiveDoctors(true), loadContractedEntities()]);
    loadQuickPresets();
    loadStudies();
    loadStats();
    loadReceptionDebts(true);
    if (RIS.facilityMode?.getModeConfig?.(loadedSettings)?.physioRehab) {
      loadPhysioPackages(true);
    }
    setupAutoRefresh();
    initRealtimeSync();
  }

  bootReceptionPage();
})();

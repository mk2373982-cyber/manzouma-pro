(function () {
  'use strict';

  const state = {
    studies: [],
    studiesMap: new Map(),
    templates: [],
    templatesMap: new Map(),
    selectedStudyId: null,
    activeDept: null,
    editorBaseline: '',
    selectedStudyImages: [],
    patientPriorStudies: [],
    priorAttachments: [],
    priorViewerState: { zoom: 1, rotation: 0 },
    activeSideTab: 'images',
    soundEnabled: localStorage.getItem('ris_doctor_sound') !== '0',
    alertStudyId: null,
    alerts: [],
    unreadAlerts: 0,
    docModalityFilter: '',
    docStatusFilter: 'pending',
    docDateFilter: 'today',
    docCustomDate: '',
    docStudiesSeq: 0,
    docSearch: '',
    docLookupDebounce: null,
    paperFitMode: true,
    currentUser: null,
    savedEditorRange: null,
    selectedStudyDocuments: [],
    signatureInserted: false,
    signatureDrafts: new Map(),
    tplEditingId: null,
    sidePanelOpen: localStorage.getItem('ris_doc_side_panel') !== null
      ? localStorage.getItem('ris_doc_side_panel') === '1'
      : window.innerWidth >= 1500
  };

  const els = {
    topRefreshBtn: document.getElementById('topRefreshBtn'),
    soundToggleBtn: document.getElementById('soundToggleBtn'),
    alertBellBtn: document.getElementById('alertBellBtn'),
    alertBellBadge: document.getElementById('alertBellBadge'),
    alertBellPanel: document.getElementById('alertBellPanel'),
    readingModeToggleBtn: document.getElementById('readingModeToggleBtn'),
    reviewAlertBanner: document.getElementById('reviewAlertBanner'),
    reviewAlertTitle: document.getElementById('reviewAlertTitle'),
    reviewAlertSubtitle: document.getElementById('reviewAlertSubtitle'),
    alertOpenStudyBtn: document.getElementById('alertOpenStudyBtn'),
    alertDismissBtn: document.getElementById('alertDismissBtn'),

    docCaseLookupForm: document.getElementById('docCaseLookupForm'),
    docCaseLookupInput: document.getElementById('docCaseLookupInput'),
    docCaseLookupBtn: document.getElementById('docCaseLookupBtn'),
    docCaseLookupResults: document.getElementById('docCaseLookupResults'),

    worklistCount: document.getElementById('worklistCount'),
    worklistContainer: document.getElementById('worklistContainer'),
    docStatusFilter: document.getElementById('docStatusFilter'),
    docCustomDateInput: document.getElementById('docCustomDateInput'),
    docActiveDateBadge: document.getElementById('docActiveDateBadge'),

    noStudySelectedState: document.getElementById('noStudySelectedState'),
    selectedStudyHeader: document.getElementById('selectedStudyHeader'),
    hdrPatientName: document.getElementById('hdrPatientName'),
    hdrPatientCaseId: document.getElementById('hdrPatientCaseId'),
    hdrAccession: document.getElementById('hdrAccession'),
    hdrModality: document.getElementById('hdrModality'),
    hdrStudyName: document.getElementById('hdrStudyName'),
    hdrStatusText: document.getElementById('hdrStatusText'),
    hdrTechNotesWrap: document.getElementById('hdrTechNotesWrap'),
    visitStudyTabs: document.getElementById('visitStudyTabs'),
    visitActiveItemBanner: document.getElementById('visitActiveItemBanner'),
    visitActiveItemNo: document.getElementById('visitActiveItemNo'),
    visitActiveItemName: document.getElementById('visitActiveItemName'),
    visitActiveItemType: document.getElementById('visitActiveItemType'),
    visitActiveItemStatus: document.getElementById('visitActiveItemStatus'),
    hdrTechNotes: document.getElementById('hdrTechNotes'),
    docPriorHistoryAlertBar: document.getElementById('docPriorHistoryAlertBar'),
    docPriorHistoryAlertText: document.getElementById('docPriorHistoryAlertText'),
    docOpenPriorTabBtn: document.getElementById('docOpenPriorTabBtn'),
    docMergeArchiveBtn: document.getElementById('docMergeArchiveBtn'),

    reportTemplateSelector: document.getElementById('reportTemplateSelector'),
    wordFontFamily: document.getElementById('wordFontFamily'),
    wordFontSize: document.getElementById('wordFontSize'),
    wordLineHeight: document.getElementById('wordLineHeight'),
    wordTextColorInput: document.getElementById('wordTextColorInput'),
    dirLtrBtn: document.getElementById('dirLtrBtn'),
    dirRtlBtn: document.getElementById('dirRtlBtn'),
    clearFormatBtn: document.getElementById('clearFormatBtn'),
    clearEditorBtn: document.getElementById('clearEditorBtn'),
    templateBuiltInBtn: document.getElementById('templateBuiltInBtn'),
    viewPacsImagesBtn: document.getElementById('viewPacsImagesBtn'),
    viewPacsImagesDot: document.getElementById('viewPacsImagesDot'),
    viewPacsImagesLabel: document.getElementById('viewPacsImagesLabel'),
    writeReportWordBtn: document.getElementById('writeReportWordBtn'),
    openSystemEditorBtn: document.getElementById('openSystemEditorBtn'),
    hdrPrintPdfBtn: document.getElementById('hdrPrintPdfBtn'),
    bottomPrintPdfBtn: document.getElementById('bottomPrintPdfBtn'),
    unifiedPreviewLink: document.getElementById('unifiedPreviewLink'),
    insertTableBtn: document.getElementById('insertTableBtn'),
    insertSonarTableBtn: document.getElementById('insertSonarTableBtn'),
    tableAddRowBtn: document.getElementById('tableAddRowBtn'),
    tableAddColBtn: document.getElementById('tableAddColBtn'),
    tableDelRowBtn: document.getElementById('tableDelRowBtn'),
    tableDelColBtn: document.getElementById('tableDelColBtn'),
    tableDelBtn: document.getElementById('tableDelBtn'),
    togglePaperZoomBtn: document.getElementById('togglePaperZoomBtn'),

    pageOverflowBanner: document.getElementById('pageOverflowBanner'),
    pageOverflowDetails: document.getElementById('pageOverflowDetails'),
    autoFitSinglePageBtn: document.getElementById('autoFitSinglePageBtn'),
    toolbarAutoFitBtn: document.getElementById('toolbarAutoFitBtn'),
    singlePageFitStatusBadge: document.getElementById('singlePageFitStatusBadge'),
    editorAttachFilesBtn: document.getElementById('editorAttachFilesBtn'),
    editorAttachCountBadge: document.getElementById('editorAttachCountBadge'),
    editorAttachmentsStrip: document.getElementById('editorAttachmentsStrip'),
    editorAttachmentsSummary: document.getElementById('editorAttachmentsSummary'),
    stripOpenGalleryBtn: document.getElementById('stripOpenGalleryBtn'),
    stripAddMoreFilesBtn: document.getElementById('stripAddMoreFilesBtn'),
    bottomAttachFilesBtn: document.getElementById('bottomAttachFilesBtn'),
    quickFitLineHeightBtn: document.getElementById('quickFitLineHeightBtn'),
    quickFitFontSizeBtn: document.getElementById('quickFitFontSizeBtn'),

    doctorHeroTitle: document.getElementById('doctorHeroTitle'),
    doctorHeroSubtitle: document.getElementById('doctorHeroSubtitle'),
    wordDeskCanvas: document.getElementById('wordDeskCanvas'),
    paperScaleOuter: document.getElementById('paperScaleOuter'),
    paperScaleInner: document.getElementById('paperScaleInner'),
    liveAlamalA4Sheet: document.getElementById('liveAlamalA4Sheet'),
    livePageBreakOverlay: document.getElementById('livePageBreakOverlay'),
    paperCustomBgSlot: document.getElementById('paperCustomBgSlot'),
    paperWatermarkSlot: document.getElementById('paperWatermarkSlot'),
    a4InnerContainer: document.getElementById('a4InnerContainer'),
    paperHeaderSlot: document.getElementById('paperHeaderSlot'),
    paperFooterSlot: document.getElementById('paperFooterSlot'),
    a4ReportHeading: document.getElementById('a4ReportHeading'),
    paperMetaSlot: document.getElementById('paperMetaSlot'),
    paperSignatureSlot: document.getElementById('paperSignatureSlot'),
    reportEditor: document.getElementById('reportEditor'),
    doctorSignatureInput: document.getElementById('doctorSignatureInput'),
    insertSignatureBtn: document.getElementById('insertSignatureBtn'),
    insertSignatureLabel: document.getElementById('insertSignatureLabel'),
    saveAsTemplateBtn: document.getElementById('saveAsTemplateBtn'),
    manageTemplatesBtn: document.getElementById('manageTemplatesBtn'),
    toggleSidePanelBtn: document.getElementById('toggleSidePanelBtn'),
    sidePanelCountBadge: document.getElementById('sidePanelCountBadge'),
    docWorkspaceBody: document.getElementById('docWorkspaceBody'),
    docSidePanel: document.getElementById('docSidePanel'),
    docDocumentsWrap: document.getElementById('docDocumentsWrap'),
    docDocumentsList: document.getElementById('docDocumentsList'),
    docDocumentsCount: document.getElementById('docDocumentsCount'),
    tplModal: document.getElementById('tplModal'),
    tplModalCloseBtn: document.getElementById('tplModalCloseBtn'),
    tplForm: document.getElementById('tplForm'),
    tplNameInput: document.getElementById('tplNameInput'),
    tplExamInput: document.getElementById('tplExamInput'),
    tplModalitySelect: document.getElementById('tplModalitySelect'),
    tplReplaceBodyWrap: document.getElementById('tplReplaceBodyWrap'),
    tplReplaceBodyChk: document.getElementById('tplReplaceBodyChk'),
    tplBodyHint: document.getElementById('tplBodyHint'),
    tplSubmitBtn: document.getElementById('tplSubmitBtn'),
    seedDefaultTemplatesBtn: document.getElementById('seedDefaultTemplatesBtn'),
    tplCancelEditBtn: document.getElementById('tplCancelEditBtn'),
    tplListFilter: document.getElementById('tplListFilter'),
    tplListSearch: document.getElementById('tplListSearch'),
    tplList: document.getElementById('tplList'),

    saveDraftBtn: document.getElementById('saveDraftBtn'),
    approveReportBtn: document.getElementById('approveReportBtn'),
    directFinalizeReportBtn: document.getElementById('directFinalizeReportBtn'),

    docTabImagesCount: document.getElementById('docTabImagesCount'),
    docTabHistoryCount: document.getElementById('docTabHistoryCount'),
    docPriorAttachmentsWrap: document.getElementById('docPriorAttachmentsWrap'),
    docPriorAttachmentsBadge: document.getElementById('docPriorAttachmentsBadge'),
    docPriorProLockedBtn: document.getElementById('docPriorProLockedBtn'),
    docPriorAttachmentsList: document.getElementById('docPriorAttachmentsList'),
    docPriorViewerModal: document.getElementById('docPriorViewerModal'),
    docPriorViewerTitle: document.getElementById('docPriorViewerTitle'),
    docPriorViewerImg: document.getElementById('docPriorViewerImg'),
    docPriorViewerPdf: document.getElementById('docPriorViewerPdf'),
    docPriorViewerDownload: document.getElementById('docPriorViewerDownload'),
    docPriorViewerZoomIn: document.getElementById('docPriorViewerZoomIn'),
    docPriorViewerZoomOut: document.getElementById('docPriorViewerZoomOut'),
    docPriorViewerZoomLabel: document.getElementById('docPriorViewerZoomLabel'),
    docPriorViewerRotate: document.getElementById('docPriorViewerRotate'),
    docPriorViewerClose: document.getElementById('docPriorViewerClose'),
    docImagesHeaderMeta: document.getElementById('docImagesHeaderMeta'),
    docImagesCountLabel: document.getElementById('docImagesCountLabel'),
    docImagesActionsBar: document.getElementById('docImagesActionsBar'),
    docFolderPathLabel: document.getElementById('docFolderPathLabel'),
    docPickImagesBtn: document.getElementById('docPickImagesBtn'),
    docImageFileInput: document.getElementById('docImageFileInput'),
    sideGalleryNoStudy: document.getElementById('sideGalleryNoStudy'),
    sideGalleryActiveWrap: document.getElementById('sideGalleryActiveWrap'),
    docPriorHistoryWrap: document.getElementById('docPriorHistoryWrap'),
    docPriorHistoryList: document.getElementById('docPriorHistoryList'),
    docDropzone: document.getElementById('docDropzone'),
    docPrintUnifiedBtn: document.getElementById('docPrintUnifiedBtn'),
    docWhatsAppBtn: document.getElementById('docWhatsAppBtn'),
    docUploadProgressWrap: document.getElementById('docUploadProgressWrap'),
    docUploadProgressLabel: document.getElementById('docUploadProgressLabel'),
    docUploadProgressPct: document.getElementById('docUploadProgressPct'),
    docUploadProgressBar: document.getElementById('docUploadProgressBar'),
    docImagesGrid: document.getElementById('docImagesGrid')
  };

  let lastAppliedDefaultDoctor = '';

  function applyDoctorStationery(rawSettings) {
    const cfg = RIS.getCenterSettings(rawSettings);
    const preprinted = cfg.print_mode === 'preprinted_paper';
    const isCustom = !preprinted && Boolean(cfg.use_custom_letterhead && cfg.letterhead_path);
    els.liveAlamalA4Sheet.classList.add('is-live-editor');
    els.liveAlamalA4Sheet.classList.toggle('is-paper-a5', cfg.report_paper_size === 'A5');

    els.liveAlamalA4Sheet.classList.toggle('is-custom-letterhead', isCustom);
    els.liveAlamalA4Sheet.classList.toggle('is-preprinted', preprinted);

    const footerMargin = Math.max(Number(cfg.bottom_margin_mm) || 0, RIS.getReportQrSource(null, cfg) ? 27 : 0);
    if (preprinted) {
      els.paperCustomBgSlot.innerHTML = '';
      els.paperWatermarkSlot.innerHTML = '';
      els.paperHeaderSlot.innerHTML = '';
      els.paperFooterSlot.innerHTML = '';
      els.a4InnerContainer.style.padding = `${cfg.top_margin_mm}mm 10mm ${footerMargin}mm`;
    } else if (isCustom) {
      els.paperCustomBgSlot.innerHTML = `<img src="${RIS.escapeHtml(cfg.letterhead_path)}" alt="" crossorigin="anonymous" class="alamal-custom-letterhead-bg" />`;
      els.paperWatermarkSlot.innerHTML = '';
      els.paperHeaderSlot.innerHTML = '';
      els.paperFooterSlot.innerHTML = '';
      els.a4InnerContainer.style.padding = `${cfg.top_margin_mm}mm 15mm ${footerMargin}mm 15mm`;
    } else {
      els.paperCustomBgSlot.innerHTML = '';
      els.a4InnerContainer.style.padding = '';
      els.paperWatermarkSlot.innerHTML = RIS.buildAlamalWatermarkHtml(cfg);
      els.paperHeaderSlot.innerHTML = RIS.buildAlamalHeaderHtml(cfg);
    }
    renderPaperFooter(cfg);

    const vocab = RIS.getFacilityVocabulary(cfg);
    if (els.doctorHeroTitle) {
      els.doctorHeroTitle.textContent = `${vocab.doctorPortalTitle} (${cfg.center_name_en || cfg.center_name_ar})`;
    }
    if (els.doctorHeroSubtitle) {
      els.doctorHeroSubtitle.textContent = `حرر ${vocab.documentNoun} مباشرة على ورقة ${cfg.report_paper_size || 'A4'} لـ ${cfg.center_name_ar} مع معاينة المرفقات والملفات السابقة وطباعة أو تحميل PDF واحد`;
    }
    if (els.a4ReportHeading) {
      els.a4ReportHeading.textContent = vocab.documentEnTitle;
    }

    const nextDefaultDoctor = cfg.default_doctor_name || 'Dr. Consultant Radiologist';
    els.doctorSignatureInput.placeholder = nextDefaultDoctor;
    const savedLocalDoctor = savedSignatureName();
    const currentInputVal = els.doctorSignatureInput.value.trim();
    // Never overwrite a name the doctor typed or the signed-in doctor's own name.
    const signedInName = state.currentUser && state.currentUser.role === 'doctor' ? state.currentUser.full_name : '';
    if (!savedLocalDoctor && (currentInputVal === '' || currentInputVal === lastAppliedDefaultDoctor)) {
      els.doctorSignatureInput.value = signedInName || nextDefaultDoctor;
    }
    lastAppliedDefaultDoctor = nextDefaultDoctor;

    renderPaperSignature();
    requestAnimationFrame(updatePaperScale);
  }

  // Contact QR is also available on custom and pre-printed stationery.
  function renderPaperFooter(rawSettings) {
    const cfg = RIS.getCenterSettings(rawSettings);
    const preprinted = cfg.print_mode === 'preprinted_paper';
    const isCustom = !preprinted && Boolean(cfg.use_custom_letterhead && cfg.letterhead_path);
    if (preprinted || isCustom) {
      els.paperFooterSlot.innerHTML = RIS.buildContactQrOverlayHtml(cfg);
      return;
    }
    const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    els.paperFooterSlot.innerHTML = RIS.buildAlamalFooterHtml(cfg, study || null);
  }

  function currentSignatureName() {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    return study?.status === 'completed' ? (study.signed_by_name || '') : els.doctorSignatureInput.value.trim();
  }

  // Signature + digital stamp: shown only after "إدراج توقيع الطبيب" or final approval
  function renderPaperSignature() {
    if (!els.paperSignatureSlot) return;
    const cfg = RIS.getCenterSettings();
    const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    const show = Boolean(state.selectedStudyId && state.signatureInserted);
    els.paperSignatureSlot.classList.toggle('is-filled', show);
    els.paperSignatureSlot.innerHTML = show
      ? RIS.buildDoctorSignatureHtml({
          signed: true,
          name: currentSignatureName(),
          title: cfg.default_doctor_title || 'Consultant Radiologist',
          signedAt: study && study.status === 'completed' ? (study.signed_at || '') : '',
          settings: cfg
        })
      : '';
    if (els.insertSignatureLabel) {
      els.insertSignatureLabel.textContent = show ? 'إزالة التوقيع' : 'إدراج توقيع الطبيب';
    }
    if (els.insertSignatureBtn) els.insertSignatureBtn.classList.toggle('is-active', show);
    requestAnimationFrame(updatePaperScale);
  }

  // Render A4 stationery immediately from cached defaults, then refresh from DB
  applyDoctorStationery(RIS.getCenterSettings());
  RIS.loadCenterSettings(true).then(applyDoctorStationery).catch(() => {});
  window.addEventListener('ris:settings-updated', (ev) => {
    applyDoctorStationery(ev.detail);
  });

  // ─── Responsive A4 Paper Auto-Fit Scaling & Single-Page Fit Guard ──────

  function readCurrentEditorFontPt() {
    const raw = (els.reportEditor?.style?.fontSize || els.wordFontSize?.value || '12pt').trim();
    const m = /^(\d+(?:\.\d+)?)\s*(pt|px)?$/i.exec(raw);
    if (!m) return 12;
    const n = Number(m[1]);
    const unit = (m[2] || 'pt').toLowerCase();
    return unit === 'px' ? n * 0.75 : n;
  }

  function readCurrentEditorLineHeight() {
    const raw = (els.reportEditor?.style?.lineHeight || els.wordLineHeight?.value || '1.5').trim();
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 1.5;
  }

  // Mirrors lib/pdf-letterhead.js & report-documents.js Page-1 budget in PDF points
  // so the Single-Page Fit Guard and «ضبط تلقائي في صفحة واحدة» match the server PDF engine.
  function estimateServerPageOneMetrics(fontPtOverride = null, lineHeightOverride = null) {
    const cfg = RIS.getCenterSettings();
    const isA5 = cfg.report_paper_size === 'A5';
    const pageWidthPt = isA5 ? 419.53 : 595.28;
    const pageHeightPt = isA5 ? 595.28 : 841.89;
    const contentWidthPt = pageWidthPt - 90; // side = 45pt on both sides
    const mmToPt = (mmVal) => mmVal * 72 / 25.4;

    const preprinted = cfg.print_mode === 'preprinted_paper';
    const custom = !preprinted && Boolean(cfg.use_custom_letterhead && cfg.letterhead_path);
    const topMm = Number.isFinite(Number(cfg.top_margin_mm)) ? Math.min(80, Math.max(0, Number(cfg.top_margin_mm))) : 42;
    const bottomMm = Number.isFinite(Number(cfg.bottom_margin_mm)) ? Math.min(80, Math.max(0, Number(cfg.bottom_margin_mm))) : 28;

    const bodyTopPt = (preprinted || custom)
      ? mmToPt(topMm) + (isA5 ? 88 : 104)
      : (isA5 ? 182 : 210);
    const footerReservePt = (preprinted || custom)
      ? Math.max(mmToPt(bottomMm), RIS.getReportQrSource(null, cfg) ? 88 : 38)
      : Math.max(mmToPt(bottomMm), 96);
    const bodyBottomPt = pageHeightPt - footerReservePt;
    const availableBodyPt = Math.max(100, bodyBottomPt - bodyTopPt);

    const fontPt = Number.isFinite(fontPtOverride) ? fontPtOverride : readCurrentEditorFontPt();
    const lineHeight = Number.isFinite(lineHeightOverride) ? lineHeightOverride : readCurrentEditorLineHeight();
    const singlePageActive = els.reportEditor?.getAttribute('data-single-page') === '1';

    // Extract logical paragraphs/lines from #reportEditor matching reportDocuments.plainText
    const rawHtml = els.reportEditor?.innerHTML || '';
    const textWithBreaks = rawHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h1|h2|h3|h4)>/gi, '\n')
      .replace(/<\/(?:td|th)>/gi, '  ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!textWithBreaks) {
      return { availableBodyPt, usedPt: 0, usageRatio: 0, serverOverflow: false };
    }

    const charsPerLine = Math.max(24, Math.floor(contentWidthPt / (fontPt * 0.54)));
    const paragraphs = textWithBreaks.split('\n');
    let wrappedLines = 0;
    for (const para of paragraphs) {
      const len = para.trim().length;
      wrappedLines += len === 0 ? 1 : Math.max(1, Math.ceil(len / charsPerLine));
    }
    const tableRows = els.reportEditor ? els.reportEditor.querySelectorAll('tr').length : 0;
    const extraBlockPt = singlePageActive ? 0 : (paragraphs.length * 1.6 + tableRows * 4);
    const sigName = currentSignatureName();
    const sigReservePt = sigName ? Math.max(26, Math.min(44, fontPt * 3.4)) : 0;
    const usedPt = wrappedLines * (fontPt * lineHeight) + extraBlockPt + sigReservePt;
    const usageRatio = usedPt / availableBodyPt;

    return {
      availableBodyPt,
      usedPt,
      usageRatio,
      serverOverflow: usedPt > availableBodyPt - 4
    };
  }

  function checkPageOverflow() {
    const paper = RIS.getCenterSettings().report_paper_size === 'A5' ? 'A5' : 'A4';
    const maxHeight = (paper === 'A5' ? 210 : 297) * 96 / 25.4;
    const rawScrollH = els.liveAlamalA4Sheet.scrollHeight || 0;
    const actualHeight = rawScrollH > 0 ? rawScrollH : maxHeight;
    const domOverflow = rawScrollH > maxHeight + 4;
    const serverMetrics = estimateServerPageOneMetrics();
    const isOverflowing = domOverflow || serverMetrics.serverOverflow;
    const domRatio = rawScrollH > 0 ? rawScrollH / maxHeight : 0;
    const pct = Math.min(250, Math.round(Math.max(domRatio, serverMetrics.usageRatio) * 100));

    els.liveAlamalA4Sheet.classList.toggle('is-overflowing', isOverflowing);
    els.liveAlamalA4Sheet.classList.toggle('is-single-page-ok', !isOverflowing && Boolean(state.selectedStudyId));
    els.pageOverflowBanner?.classList.toggle('hidden', !isOverflowing);

    if (els.singlePageFitStatusBadge) {
      if (isOverflowing) {
        els.singlePageFitStatusBadge.className = 'inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-300 bg-red-50 text-red-800 text-[11px] font-extrabold whitespace-nowrap';
        els.singlePageFitStatusBadge.textContent = `⚠ تجاوز حدود صفحة ${paper} (${pct}%)`;
      } else {
        const fitted = els.reportEditor?.getAttribute('data-single-page') === '1';
        els.singlePageFitStatusBadge.className = 'inline-flex items-center gap-1 px-2 py-1 rounded-md border border-teal-200 bg-teal-50 text-teal-800 text-[11px] font-bold whitespace-nowrap';
        els.singlePageFitStatusBadge.textContent = fitted
          ? `✓ مضبوط في صفحة ${paper} واحدة (${Math.max(1, Math.min(100, pct))}%)`
          : `✓ ضمن صفحة ${paper} واحدة${pct > 0 ? ` (${Math.min(100, pct)}%)` : ''}`;
      }
    }

    if (isOverflowing) {
      els.pageOverflowDetails.textContent = `تجاوز محتوى التقرير حدود ورقة ${paper} الواحدة (${pct}%) — اضغط «ضبط تلقائي في صفحة واحدة» لملاءمة حجم الخط وتباعد الأسطر مع محرك الطباعة دون ترحيل أي سطر لصفحة ثانية.`;
    }
    renderLivePageBreaks(paper, maxHeight, isOverflowing ? Math.max(actualHeight, maxHeight * Math.max(1.08, serverMetrics.usageRatio)) : maxHeight);
    return !isOverflowing;
  }

  // Render visual page-break separators across the live editor sheet so a
  // long report is visibly split into multiple A4/A5 pages instead of
  // appearing as one continuous unbounded sheet. Uses the pre-defined
  // .live-page-break-overlay / .live-page-break-line / .live-page-break-label
  // / .a4-page-number-bar CSS classes (previously unused dead CSS).
  function renderLivePageBreaks(paper, pageHeightPx, totalH) {
    const overlay = els.livePageBreakOverlay;
    if (!overlay) return;
    overlay.innerHTML = '';
    if (totalH <= pageHeightPx + 4) return; // single page — no separators needed

    const totalPages = Math.ceil(totalH / pageHeightPx);
    const safePx = pageHeightPx || 1123;

    // Stacked-page separator at the start of every page from page 2 onward.
    // The 16px divider is centred on the page boundary so the gap straddles
    // the upper page's bottom edge and the lower page's top edge.
    for (let p = 2; p <= totalPages; p++) {
      const top = (p - 1) * safePx - 8;
      const line = document.createElement('div');
      line.className = 'live-page-break-line';
      line.style.top = `${top}px`;
      const label = document.createElement('span');
      label.className = 'live-page-break-label';
      label.textContent = `صفحة ${p}`;
      line.appendChild(label);
      overlay.appendChild(line);
    }

    // Footer bar summarising the total page count.
    const bar = document.createElement('div');
    bar.className = 'a4-page-number-bar';
    bar.style.position = 'absolute';
    bar.style.bottom = '2px';
    bar.style.left = '0';
    bar.style.right = '0';
    bar.innerHTML = `<span>صفحة ${totalPages} من ${totalPages}</span><span>التقرير مكون من ${totalPages} صفحة</span>`;
    overlay.appendChild(bar);
  }

  function updatePaperScale() {
    const paperW = (RIS.getCenterSettings().report_paper_size === 'A5' ? 148 : 210) * 96 / 25.4;
    const availableW = Math.max(320, els.wordDeskCanvas.clientWidth - 48);
    const scale = state.paperFitMode ? Math.min(1.25, availableW / paperW) : 1;
    const naturalH = els.liveAlamalA4Sheet.offsetHeight || 1123;

    els.paperScaleInner.style.width = `${paperW}px`;
    els.paperScaleInner.style.transform = Math.abs(scale - 1) > 0.005 ? `scale(${scale})` : 'none';
    els.paperScaleOuter.style.width = `${Math.round(paperW * scale)}px`;
    els.paperScaleOuter.style.height = `${Math.round(naturalH * scale)}px`;
    els.togglePaperZoomBtn.textContent = state.paperFitMode
      ? `ملاءمة (${Math.round(scale * 100)}%)`
      : 'حجم 100%';

    checkPageOverflow();
  }

  els.togglePaperZoomBtn?.addEventListener('click', () => {
    state.paperFitMode = !state.paperFitMode;
    updatePaperScale();
  });

  window.addEventListener('resize', updatePaperScale);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(updatePaperScale);
    ro.observe(els.wordDeskCanvas);
    ro.observe(els.liveAlamalA4Sheet);
  }
  requestAnimationFrame(updatePaperScale);

  // ─── Sound & Reading Room Theme Toggles ─────────────────────────────────

  function syncSoundButton() {
    els.soundToggleBtn.textContent = state.soundEnabled ? 'التنبيه الصوتي: مفعل' : 'التنبيه الصوتي: صامت';
  }
  syncSoundButton();
  // Unlock the shared Web Audio context on the first user gesture so notification chimes can play.
  const unlockOnGesture = () => { RIS.unlockAudio(); };
  document.addEventListener('pointerdown', unlockOnGesture, { once: true });
  document.addEventListener('keydown', unlockOnGesture, { once: true });
  document.addEventListener('touchstart', unlockOnGesture, { once: true });
  els.soundToggleBtn?.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem('ris_doctor_sound', state.soundEnabled ? '1' : '0');
    syncSoundButton();
    if (state.soundEnabled) {
      RIS.playNotificationChime();
      RIS.showToast('تم تفعيل التنبيه الصوتي للحالات الجاهزة للمراجعة', 'info', 2200);
    }
  });

  function applyReadingRoomTheme(isDark) {
    document.body.classList.toggle('reading-room-dark', isDark);
    els.readingModeToggleBtn.textContent = isDark ? 'الوضع النهاري المشرق' : 'وضع غرفة القراءة الداكن';
    localStorage.setItem('ris_reading_dark', isDark ? '1' : '0');
  }
  applyReadingRoomTheme(localStorage.getItem('ris_reading_dark') === '1');
  els.readingModeToggleBtn?.addEventListener('click', () => {
    applyReadingRoomTheme(!document.body.classList.contains('reading-room-dark'));
  });

  // Remember a display name per authenticated account, never across doctors
  // sharing a browser. Ignore the older shared ris_doctor_name preference.
  function savedSignatureName() {
    if (!state.currentUser) return '';
    try { return localStorage.getItem(`ris_doctor_name:${state.currentUser.id}`) || ''; } catch (_) { return ''; }
  }
  els.doctorSignatureInput?.addEventListener('input', () => {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (!state.currentUser || !study || ['completed', 'cancelled'].includes(study.status)) return;
    const value = els.doctorSignatureInput.value.trim();
    state.signatureDrafts.set(String(study.id), value);
    try {
      const key = `ris_doctor_name:${state.currentUser.id}`;
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch (_) { /* Signature editing still works if storage is disabled. */ }
    renderPaperSignature();
  });

  // ─── Load Studies & Templates ───────────────────────────────────────────

  async function loadStudies(silent = false) {
    const seq = ++state.docStudiesSeq;
    try {
      const adminProvVal = document.getElementById('docAdminProviderFilter')?.value || '';
      const isAdmin = Boolean(state.currentUser && state.currentUser.role === 'admin');
      const qs = window.RISDoctorWorkflow && typeof window.RISDoctorWorkflow.buildWorklistQuery === 'function'
        ? window.RISDoctorWorkflow.buildWorklistQuery({
          dateFilter: state.docDateFilter,
          customDate: state.docCustomDate,
          statusFilter: state.docStatusFilter,
          modalityFilter: state.docModalityFilter,
          performingProviderId: adminProvVal,
          isAdmin
        })
        : new URLSearchParams({
          date: state.docDateFilter === 'custom' && state.docCustomDate ? state.docCustomDate : (state.docDateFilter || 'today'),
          ...(isAdmin && adminProvVal ? { performing_provider_id: adminProvVal } : {})
        }).toString();
      const prevSelected = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
      const rows = await RIS.apiFetch('/api/studies' + (qs ? `?${qs}` : ''));
      if (seq !== state.docStudiesSeq) return;
      state.studies = rows;
      const nextMap = new Map(rows.map((r) => [String(r.id), r]));
      if (state.selectedStudyId && !nextMap.has(String(state.selectedStudyId))) {
        try {
          const freshSelected = await RIS.apiFetch(`/api/studies/${encodeURIComponent(state.selectedStudyId)}`);
          if (freshSelected && freshSelected.id) {
            nextMap.set(String(freshSelected.id), freshSelected);
          }
        } catch (_) {
          if (prevSelected) nextMap.set(String(prevSelected.id), prevSelected);
        }
      }
      if (seq !== state.docStudiesSeq) return;
      state.studiesMap = nextMap;
      renderWorklist();
      if (state.selectedStudyId && state.studiesMap.has(String(state.selectedStudyId))) {
        populateA4FromStudy(state.studiesMap.get(String(state.selectedStudyId)));
        // Keep visit tabs/banner in sync after every refresh (15s poll,
        // realtime events, save/approval callbacks).
        syncVisitTabsForSelection();
      }
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  async function loadTemplates() {
    try {
      const rows = await RIS.apiFetch('/api/report_templates');
      state.templates = rows;
      state.templatesMap = new Map(rows.map((r) => [String(r.id), r]));
      const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
      populateTemplatesDropdown(study ? study.modality : '');
      renderTemplatesList();
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      RIS.showToast(err.message, 'error');
    }
  }

  function populateTemplatesDropdown(preferredModality = '') {
    const grouped = new Map();
    const modOrder = preferredModality
      ? [preferredModality, 'X-Ray', 'CT', 'MRI', 'US']
      : ['X-Ray', 'CT', 'MRI', 'US'];
    const seenMods = new Set();

    for (const t of state.templates) {
      const m = t.modality || 'Other';
      if (!grouped.has(m)) grouped.set(m, []);
      grouped.get(m).push(t);
    }

    let html = '<option value="">-- اختر قالباً لإدراجه عند موضع المؤشر --</option>';
    for (const mod of modOrder) {
      if (seenMods.has(mod) || !grouped.has(mod)) continue;
      seenMods.add(mod);
      const label = mod === preferredModality ? `${mod} ★ (قوالب هذا الفحص)` : mod;
      html += `<optgroup label="${RIS.escapeHtml(label)}">`;
      for (const t of grouped.get(mod)) {
        html += `<option value="${t.id}">[${RIS.escapeHtml(t.modality)}] ${RIS.escapeHtml(t.title)}</option>`;
      }
      html += '</optgroup>';
    }
    for (const [mod, list] of grouped.entries()) {
      if (seenMods.has(mod)) continue;
      html += `<optgroup label="${RIS.escapeHtml(mod)}">`;
      for (const t of list) {
        html += `<option value="${t.id}">[${RIS.escapeHtml(t.modality)}] ${RIS.escapeHtml(t.title)}</option>`;
      }
      html += '</optgroup>';
    }
    els.reportTemplateSelector.innerHTML = html;

    const clinicSel = document.getElementById('clinicMacroSelect');
    if (clinicSel) {
      const clinicTpls = state.templates.filter((t) => t.modality === 'CLINIC');
      clinicSel.innerHTML = '<option value="">— اختر روشتة جاهزة لتعبئة التشخيص والأدوية —</option>' +
        clinicTpls.map((t) => `<option value="${t.id}">${RIS.escapeHtml(t.title)}</option>`).join('');
    }
    const physioSel = document.getElementById('physioMacroSelect');
    if (physioSel) {
      const physioTpls = state.templates.filter((t) => t.modality === 'PHYSIO');
      physioSel.innerHTML = '<option value="">— اختر بروتوكول تأهيل جاهز —</option>' +
        physioTpls.map((t) => `<option value="${t.id}">${RIS.escapeHtml(t.title)}</option>`).join('');
    }
  }

  function renderWorklist() {
    const q = state.docSearch.toLowerCase();
    const myId = state.currentUser ? Number(state.currentUser.id) : null;
    const isDoctorRole = Boolean(state.currentUser && state.currentUser.role === 'doctor');
    const toggles = RIS.facilityMode?.getEffectiveFeatureToggles?.() || {};
    const vocab = RIS.getFacilityVocabulary();

    const modeCfg = RIS.facilityMode?.getModeConfig?.();
    const allowedModalities = modeCfg && Array.isArray(modeCfg.modalities) ? new Set(modeCfg.modalities) : null;

    const filtered = state.studies.filter((s) => {
      if (s.status === 'cancelled' || s.status === 'rescheduled') return false;
      if (allowedModalities && !allowedModalities.has(s.modality)) return false;
      if (isDoctorRole && myId) {
        const effProv = s.performing_provider_id || s.assigned_doctor_id || null;
        if (effProv && Number(effProv) !== myId) return false;
        if (toggles.strict_provider_privacy && Number(effProv) !== myId) return false;
      }
      if (state.docModalityFilter && s.modality !== state.docModalityFilter) return false;
      if (state.docStatusFilter === 'pending' && s.status === 'completed') return false;
      if (state.docStatusFilter === 'ready_for_review' && s.status !== 'in_review' && s.status !== 'ready_for_review') return false;
      if (state.docStatusFilter === 'completed' && s.status !== 'completed') return false;
      if (q) {
        const hay = `${s.full_name} #${s.patient_id} ${s.patient_id} ${s.accession_number} ${s.patient_code} ${s.phone || ''} ${s.study_name} ${s.assigned_doctor_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const getPriority = (item) => {
      const isAssignedToMe = myId && Number(item.assigned_doctor_id) === myId;
      if (item.status === 'in_review' && isAssignedToMe) return 0;
      if (item.status === 'in_review') return 1;
      if (item.status === 'ready_for_review') return 2;
      if (item.status === 'in_progress') return 3;
      if (item.status === 'waiting') return 4;
      return 5;
    };

    filtered.sort((a, b) => {
      const diff = getPriority(a) - getPriority(b);
      if (diff !== 0) return diff;
      const sentA = a.sent_to_doctor_at ? Date.parse(a.sent_to_doctor_at.replace(' ', 'T') + 'Z') || 0 : 0;
      const sentB = b.sent_to_doctor_at ? Date.parse(b.sent_to_doctor_at.replace(' ', 'T') + 'Z') || 0 : 0;
      if (sentA !== sentB) return sentB - sentA;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });

    const delayedCount = filtered.filter((item) => typeof RIS.getStudyWaitMinutes === 'function' && RIS.getStudyWaitMinutes(item) >= 30).length;
    els.worklistCount.textContent = delayedCount > 0
      ? `${filtered.length} حالة · ⏱ ${delayedCount} متأخرة`
      : `${filtered.length} حالة`;

    if (!filtered.length) {
      els.worklistContainer.innerHTML = `<div class="p-8 text-center text-xs text-slate-400">لا توجد حالات مطابقة حالياً.</div>`;
      return;
    }

    els.worklistContainer.innerHTML = filtered.map((s) => {
      const isSelected = String(s.id) === String(state.selectedStudyId);
      const isInReview = s.status === 'in_review';
      const isAssignedToMe = isInReview && myId && Number(s.assigned_doctor_id) === myId;
      const isReady = s.status === 'ready_for_review' || isInReview;
      const imgCount = Number(s.image_count) || 0;
      const totalExams = Number(s.patient_study_count) || 1;
      const statusColor = s.status === 'completed'
        ? 'text-emerald-400'
        : isAssignedToMe
          ? 'text-cyan-300'
          : isReady
            ? 'text-indigo-300'
            : s.status === 'in_progress'
              ? 'text-sky-400'
              : 'text-amber-400';
      const pacsAllowedForRow = !window.RISFacilityMode || window.RISFacilityMode.isPacsAllowed(null, s);
      const isPacsReady = Boolean(pacsAllowedForRow && (s.images_ready || s.pacs_status === 'Images Ready'));
      const statusLabel = s.status === 'completed'
        ? 'مكتمل'
        : isAssignedToMe
          ? 'مرسلة لك ✓'
          : isInReview
            ? (s.assigned_doctor_name ? `مرسلة · ${s.assigned_doctor_name}` : 'مرسلة للمراجعة ✓')
            : isPacsReady
              ? 'Images Ready · جاهز'
              : s.status === 'ready_for_review'
                ? 'جاهز للمراجعة'
                : s.status === 'in_progress'
                  ? 'قيد الكتابة'
                  : 'في الانتظار';

      const rowBg = isSelected
        ? 'bg-teal-900/55 ring-1 ring-inset ring-teal-400/50'
        : isAssignedToMe
          ? 'bg-indigo-950/80 hover:bg-indigo-900/65 ring-1 ring-inset ring-cyan-400/35'
          : isReady
            ? 'bg-indigo-950/50 hover:bg-indigo-900/45'
            : 'hover:bg-white/5';

      const studyDay = s.created_at ? String(s.created_at).slice(0, 10) : '';
      const showDayChip = Boolean(studyDay && state.docDateFilter !== 'today');

      return `
        <button
          type="button"
          data-study-id="${s.id}"
          class="worklist-item w-full text-right p-3.5 transition-colors block ${rowBg}"
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="font-bold text-sm text-white truncate">${RIS.escapeHtml(s.full_name)}</span>
            <span class="text-[11px] font-mono font-bold text-teal-300 shrink-0">${RIS.escapeHtml(s.modality)}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs text-slate-300 truncate">${RIS.escapeHtml(s.study_name)}</div>
            <div class="flex items-center gap-1 shrink-0">
              ${typeof RIS.renderWaitTimeBadge === 'function' ? RIS.renderWaitTimeBadge(s, { dark: true }) : ''}
              ${showDayChip ? `<span class="text-[10px] font-mono text-slate-400 bg-slate-900/80 border border-slate-700/70 px-1.5 py-0.5 rounded shrink-0" dir="ltr">${RIS.escapeHtml(studyDay)}</span>` : ''}
            </div>
          </div>
          ${(() => {
            const vCount = Number(s.visit_study_count) || 1;
            if (vCount < 2) return '';
            const vIds = String(s.visit_study_ids || '').split(',').filter(Boolean);
            const vNames = String(s.visit_study_names || '').split(' · ');
            return `<div class="visit-chip-row" title="عناصر الزيارة الموحدة">${vNames.map((nm, i) => {
              const own = String(vIds[i] || '') === String(s.id);
              return `<span class="visit-chip ${own ? 'is-own' : ''}">${i + 1}. ${RIS.escapeHtml(nm)}</span>`;
            }).join('')}</div>`;
          })()}
          <div class="flex items-center justify-between gap-2 mt-2 text-[11px]">
            <span class="font-mono text-slate-400 truncate"><span class="text-teal-300 font-extrabold">ID ${RIS.escapeHtml(s.patient_code)}</span> · ${RIS.escapeHtml(s.accession_number)} · <span class="${imgCount > 0 ? 'text-cyan-300 font-semibold' : 'text-slate-500'}">${imgCount} صور</span>${isPacsReady ? ' · <span class="text-emerald-300 font-extrabold">PACS ✓</span>' : ''}${totalExams > 1 ? ` · <span class="text-teal-300 font-semibold">${totalExams} ${RIS.escapeHtml(vocab.servicePlural)}</span>` : ''}</span>
            <span class="font-bold ${statusColor} shrink-0">${RIS.escapeHtml(statusLabel)}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function setActiveSideTab(tabName) {
    state.activeSideTab = tabName === 'history' ? 'history' : 'images';
    document.querySelectorAll('.doc-side-tab-btn').forEach((btn) => {
      const active = btn.dataset.sideTab === state.activeSideTab;
      btn.className = active
        ? 'doc-side-tab-btn py-1.5 px-2 text-xs font-bold rounded-lg bg-white text-[#0f3b68] shadow-sm transition-colors whitespace-nowrap'
        : 'doc-side-tab-btn py-1.5 px-2 text-xs font-semibold rounded-lg text-slate-600 hover:text-[#0f3b68] transition-colors whitespace-nowrap';
    });

    const hasStudy = Boolean(state.selectedStudyId);
    els.sideGalleryNoStudy.classList.toggle('hidden', hasStudy);
    if (!hasStudy) {
      els.sideGalleryActiveWrap.classList.add('hidden');
      els.docPriorHistoryWrap.classList.add('hidden');
      els.docImagesActionsBar.classList.add('hidden');
      return;
    }

    const showImages = state.activeSideTab === 'images';
    els.sideGalleryActiveWrap.classList.toggle('hidden', !showImages);
    els.docImagesActionsBar.classList.toggle('hidden', !showImages);
    els.docImagesHeaderMeta.classList.toggle('hidden', !showImages);
    els.docPriorHistoryWrap.classList.toggle('hidden', showImages);
  }

  document.querySelectorAll('.doc-side-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setActiveSideTab(btn.dataset.sideTab));
  });

  els.docOpenPriorTabBtn?.addEventListener('click', () => {
    setActiveSideTab('history');
  });

  // Permanent patient medical record (read-only mirror of the Smart Helper
  // record API). Notes are authored in the Word Smart Helper so there is a
  // single clinical editing surface.
  document.getElementById('docOpenRecordBtn')?.addEventListener('click', () => {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    const patientId = study ? study.patient_id : null;
    if (!patientId) {
      RIS.showToast('اختر حالة المريض أولاً لعرض الملف الطبي الدائم.', 'warning');
      return;
    }
    if (window.RISPatientRecord) window.RISPatientRecord.open(patientId, study ? study.id : null);
  });

  els.docMergeArchiveBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (!study) return;
    const button = els.docMergeArchiveBtn;
    const label = button.textContent;
    button.disabled = true;
    try {
      const ordered = await RIS.loadStudiesForMerge(study, state.patientPriorStudies || []);
      if (!ordered.length) return;
      button.textContent = 'جاري الدمج…';
      const result = await RIS.generateMultiStudyCasePdf(ordered, {
        content: 'all',
        open: true,
        filename: `${study.patient_code || study.id}_merged.pdf`
      });
      await RIS.saveCompiledPdf(study.id, result.blob, result.filename);
      RIS.openPdfBlob(result.blob, result.filename);
      RIS.showToast(`تم حفظ الملف المدمج في أرشيف المريض (${result.studyCount} فحص)`, 'success');
    } catch (error) {
      RIS.showToast(error.message || 'تعذر إنشاء الملف المدمج', 'error');
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });

  function populateA4FromStudy(study) {
    const st = RIS.statusMeta(study.status);
    els.noStudySelectedState.classList.add('hidden');
    els.selectedStudyHeader.classList.remove('hidden');

    els.doctorSignatureInput.value = ['completed', 'cancelled'].includes(study.status)
      ? (study.signed_by_name || '')
      : (state.signatureDrafts.get(String(study.id)) ?? (study.signed_by_name || savedSignatureName() || state.currentUser?.full_name || state.currentUser?.username || ''));
    els.hdrPatientName.textContent = study.full_name;
    els.hdrPatientCaseId.textContent = `Case ID: ${study.patient_code || study.patient_id || '—'}`;
    els.hdrAccession.textContent = study.accession_number;
    els.hdrModality.textContent = study.modality;
    els.hdrStudyName.textContent = study.study_name;
    els.hdrStatusText.textContent = st.shortLabel;
    els.hdrStatusText.className = st.textClass;

    if (study.technician_notes) {
      els.hdrTechNotes.textContent = study.technician_notes;
      els.hdrTechNotesWrap.classList.remove('hidden');
    } else {
      els.hdrTechNotesWrap.classList.add('hidden');
    }

    // Letterhead patient metadata grid (same builder as print / PDF)
    els.paperMetaSlot.innerHTML = RIS.buildReportMetaTableHtml(study);
    renderPaperFooter();

    els.insertSignatureBtn && (els.insertSignatureBtn.disabled = true);
    const isCompleted = study.status === 'completed';
    const locked = isCompleted || study.status === 'cancelled';
    const wordAllowed = !window.RISFacilityMode || window.RISFacilityMode.isWordHelperAllowed(null, study);
    const pacsAllowed = !window.RISFacilityMode || window.RISFacilityMode.isPacsAllowed(null, study);

    if (els.doctorSignatureInput) els.doctorSignatureInput.disabled = locked;
    if (els.reportEditor) els.reportEditor.contentEditable = 'false';
    if (els.saveDraftBtn) els.saveDraftBtn.disabled = locked;
    if (els.templateBuiltInBtn) els.templateBuiltInBtn.disabled = locked;
    if (els.writeReportWordBtn) {
      els.writeReportWordBtn.disabled = locked || !wordAllowed;
      els.writeReportWordBtn.classList.toggle('hidden', locked || !wordAllowed);
    }
    const toolbarOpenWordBtn = document.getElementById('toolbarOpenWordBtn');
    if (toolbarOpenWordBtn) {
      toolbarOpenWordBtn.disabled = locked || !wordAllowed;
      toolbarOpenWordBtn.classList.toggle('hidden', locked || !wordAllowed);
    }
    if (els.openSystemEditorBtn) {
      els.openSystemEditorBtn.disabled = locked || !wordAllowed;
      els.openSystemEditorBtn.classList.toggle('hidden', locked || !wordAllowed);
    }
    if (els.hdrPrintPdfBtn) {
      els.hdrPrintPdfBtn.classList.toggle('hidden', !isCompleted);
    }
    if (els.bottomPrintPdfBtn) {
      els.bottomPrintPdfBtn.classList.toggle('hidden', !isCompleted);
    }
    if (els.docPrintUnifiedBtn) {
      els.docPrintUnifiedBtn.classList.toggle('hidden', !isCompleted);
    }
    if (els.viewPacsImagesBtn) {
      els.viewPacsImagesBtn.classList.toggle('hidden', !pacsAllowed);
      els.viewPacsImagesBtn.disabled = !pacsAllowed || study.status === 'cancelled';
      const pacsReady = Boolean(pacsAllowed && (study.images_ready || study.pacs_status === 'Images Ready'));
      els.viewPacsImagesDot?.classList.toggle('hidden', !pacsReady);
      if (els.viewPacsImagesLabel) {
        els.viewPacsImagesLabel.textContent = pacsReady
          ? 'عرض الصور · صور PACS جاهزة'
          : 'عرض الصور';
      }
    }
    els.approveReportBtn.disabled = locked;
    els.approveReportBtn.classList.toggle('hidden', isCompleted);
    if (els.directFinalizeReportBtn) {
      els.directFinalizeReportBtn.disabled = locked;
      els.directFinalizeReportBtn.classList.toggle('hidden', isCompleted);
    }
    if (els.editorAttachFilesBtn) {
      els.editorAttachFilesBtn.disabled = locked;
    }
    if (els.bottomAttachFilesBtn) {
      els.bottomAttachFilesBtn.disabled = locked;
      els.bottomAttachFilesBtn.classList.toggle('hidden', isCompleted);
    }
    if (els.toolbarAutoFitBtn) {
      els.toolbarAutoFitBtn.disabled = locked;
    }
    syncApprovedPdfButton();

    // Activate Side Images Gallery & History Tabs
    els.docFolderPathLabel.textContent = study.folder_path || `uploads/patient_${study.patient_id}_study_${study.id}`;
    const initialCount = Number(study.image_count) || state.selectedStudyImages.length || 0;
    els.docImagesCountLabel.textContent = `${initialCount} صورة`;
    els.docTabImagesCount.textContent = String(initialCount + (Number(study.document_count) || state.selectedStudyDocuments.length || 0));
    updateSidePanelBadge();
    setActiveSideTab(state.activeSideTab);
    requestAnimationFrame(updatePaperScale);
  }

  function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  function renderDocStudyDocuments(documents) {
    state.selectedStudyDocuments = Array.isArray(documents) ? documents : [];
    const docs = state.selectedStudyDocuments;
    els.docDocumentsWrap.classList.toggle('hidden', !docs.length);
    els.docDocumentsCount.textContent = String(docs.length);
    els.docDocumentsList.innerHTML = docs.map((d) => `
      <div class="pdf-card">
        <div class="pdf-card-icon" aria-hidden="true">PDF</div>
        <div class="pdf-card-body">
          <div class="pdf-card-name" dir="auto" title="${RIS.escapeHtml(d.display_name || d.filename)}">${RIS.escapeHtml(d.display_name || d.filename)}</div>
          <div class="pdf-card-meta">${RIS.escapeHtml(formatFileSize(d.size))}${d.uploaded_at ? ` · ${RIS.escapeHtml(RIS.formatDateEn(d.uploaded_at))}` : ''}</div>
        </div>
        <div class="pdf-card-actions">
          <a href="${RIS.escapeHtml(d.url)}" target="_blank" rel="noopener" class="pdf-card-open">فتح / معاينة</a>
          <button type="button" data-doc-pdf-del="${RIS.escapeHtml(d.filename)}" class="pdf-card-del" title="حذف الملف">حذف</button>
        </div>
      </div>
    `).join('');
    updateSidePanelBadge();
  }

  function updateSidePanelBadge() {
    const imgCount = state.selectedStudyImages.length;
    const docCount = state.selectedStudyDocuments.length;
    const total = imgCount + docCount;
    if (els.sidePanelCountBadge) els.sidePanelCountBadge.textContent = String(total);
    if (els.editorAttachCountBadge) els.editorAttachCountBadge.textContent = String(total);
    if (els.docTabImagesCount) els.docTabImagesCount.textContent = String(total);
    if (els.editorAttachmentsStrip && els.editorAttachmentsSummary) {
      const hasStudy = Boolean(state.selectedStudyId);
      els.editorAttachmentsStrip.classList.toggle('hidden', !hasStudy || total === 0);
      if (total > 0) {
        const parts = [];
        if (imgCount > 0) parts.push(`${imgCount} صورة`);
        if (docCount > 0) parts.push(`${docCount} ملف PDF`);
        els.editorAttachmentsSummary.textContent = `مرفقات الحالة الجاهزة للدمج (${parts.join(' + ')}) — ستُدمج تلقائياً كصفحات تالية في ملف الـ PDF النهائي عند الاعتماد.`;
      }
    }
  }

  function renderDocStudyImages(images, documents, imagesPurgedFlag = undefined) {
    state.selectedStudyImages = images || [];
    if (imagesPurgedFlag !== undefined) {
      state.selectedStudyImagesPurged = Boolean(imagesPurgedFlag);
    }
    if (documents !== undefined) renderDocStudyDocuments(documents);
    els.docImagesCountLabel.textContent = `${state.selectedStudyImages.length} صورة${state.selectedStudyDocuments.length ? ` · ${state.selectedStudyDocuments.length} PDF` : ''}`;
    updateSidePanelBadge();

    if (!state.selectedStudyImages.length) {
      const isPurged = Boolean(state.selectedStudyImagesPurged || (state.selectedStudy && state.selectedStudy.images_purged));
      els.docImagesGrid.innerHTML = isPurged
        ? `
          <div class="col-span-full py-6 px-4 text-center border border-teal-200 bg-teal-50/70 rounded-xl">
            <div class="text-xs font-bold text-teal-900 leading-relaxed">ملف المريض والتقرير الطبي مكتملان، وتمت أرشفة الصور الخام تلقائياً لتوفير المساحة</div>
          </div>
        `
        : `
          <div class="col-span-full py-8 px-3 text-center border border-dashed border-slate-200 rounded-xl">
            <div class="doc-text-muted text-xs text-slate-400">لا توجد صور مرفوعة بعد لهذه الحالة.</div>
          </div>
        `;
      return;
    }

    els.docImagesGrid.innerHTML = state.selectedStudyImages.map((img, idx) => `
      <div class="bg-[#08111F] border border-slate-300/70 rounded-xl overflow-hidden group shadow-sm">
        <button type="button" data-doc-img-open="${idx}" class="relative block w-full aspect-[4/3] overflow-hidden focus:outline-none">
          <img src="${RIS.escapeHtml(img.url)}" alt="${RIS.escapeHtml(img.filename)}" loading="lazy" class="w-full h-full object-contain bg-[#040912] group-hover:scale-[1.03] transition-transform duration-150">
          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-mono font-bold text-white">#${idx + 1}</span>
        </button>
        <div class="px-2.5 py-1.5 bg-slate-900 text-slate-200 flex items-center justify-between gap-2 text-[11px]">
          <button type="button" data-doc-img-open="${idx}" class="font-mono truncate text-left hover:text-teal-300 transition-colors" dir="ltr" title="اضغط للتكبير: ${RIS.escapeHtml(img.filename)}">
            ${RIS.escapeHtml(img.filename)}
          </button>
          <button type="button" data-doc-img-del="${RIS.escapeHtml(img.filename)}" class="text-red-400 hover:text-red-300 font-bold px-1 shrink-0" title="حذف الصورة">حذف</button>
        </div>
      </div>
    `).join('');
  }

  function renderPriorStudiesHistory(priorStudies, patientMeta) {
    state.patientPriorStudies = Array.isArray(priorStudies) ? priorStudies : [];
    els.docTabHistoryCount.textContent = String(state.patientPriorStudies.length);

    if (!state.patientPriorStudies.length) {
      els.docPriorHistoryAlertBar.classList.add('hidden');
      els.docPriorHistoryList.innerHTML = `
        <div class="py-8 px-3 text-center border border-dashed border-slate-200 rounded-xl">
          <div class="doc-text-primary text-xs font-semibold text-slate-600">لا توجد فحوصات سابقة لهذا المريض</div>
          <div class="doc-text-muted text-[11px] text-slate-400 mt-1">هذا أول فحص مسجل تحت رقم الملف ${RIS.escapeHtml(patientMeta ? patientMeta.patient_code : '')}</div>
        </div>
      `;
      return;
    }

    const count = state.patientPriorStudies.length;
    const currentStudy = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    const matchingPrior = currentStudy
      ? state.patientPriorStudies.find((p) => (
        p.status === 'completed' && (
          p.modality === currentStudy.modality ||
          String(p.study_name || '').trim().toLowerCase() === String(currentStudy.study_name || '').trim().toLowerCase()
        )
      ))
      : null;
    const latestPrior = matchingPrior || state.patientPriorStudies[0];
    if (matchingPrior) {
      els.docPriorHistoryAlertText.textContent = `يوجد سجل سابق مطابق للمريض بتاريخ ${RIS.formatDateEn(matchingPrior.created_at)} (${matchingPrior.modality} · ${matchingPrior.study_name}) — اضغط للمقارنة`;
      els.docOpenPriorTabBtn.textContent = `مقارنة السجل السابق (${count})`;
    } else {
      els.docPriorHistoryAlertText.textContent = `يوجد ${count} ${count === 1 ? 'فحص سابق' : 'فحوصات سابقة'} لهذا المريض (أحدثها: ${latestPrior.modality} · ${latestPrior.study_name} بتاريخ ${RIS.formatDateEn(latestPrior.created_at)})`;
      els.docOpenPriorTabBtn.textContent = `عرض الفحوصات السابقة (${count})`;
    }
    els.docPriorHistoryAlertBar.classList.remove('hidden');

    els.docPriorHistoryList.innerHTML = state.patientPriorStudies.map((p) => {
      const st = RIS.statusMeta(p.status);
      const imgs = Array.isArray(p.images) ? p.images : [];
      const plainSnippet = String(p.report_text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return `
        <div class="rounded-xl border border-slate-200/90 bg-slate-50/75 p-3 space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 text-[11px] font-mono">
                <span class="font-bold text-teal-700">${RIS.escapeHtml(p.modality)}</span>
                <span class="text-slate-300">·</span>
                <span class="text-slate-500">${RIS.escapeHtml(RIS.formatDateEn(p.created_at))}</span>
              </div>
              <div class="doc-text-primary text-xs font-bold text-[#0B1F3A] mt-0.5">${RIS.escapeHtml(p.study_name)}</div>
              <div class="text-[10.5px] font-mono text-slate-500 mt-0.5">${RIS.escapeHtml(p.accession_number)} · <span class="${st.textClass}">${RIS.escapeHtml(st.shortLabel)}</span></div>
            </div>
          </div>
          ${plainSnippet ? `<div class="text-[11px] text-slate-600 line-clamp-2 bg-white border border-slate-100 rounded-lg px-2.5 py-1.5" dir="auto">${RIS.escapeHtml(plainSnippet.slice(0, 140))}${plainSnippet.length > 140 ? '…' : ''}</div>` : ''}
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button type="button" data-prior-view="${p.id}" class="px-2.5 py-1 text-[11px] font-bold bg-[#0f3b68] hover:bg-[#154e87] text-white rounded-lg transition-colors">
              عرض التقرير والمقارنة
            </button>
            ${imgs.length > 0 ? `
              <button type="button" data-prior-images="${p.id}" class="px-2.5 py-1 text-[11px] font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg transition-colors">
                الصور (${imgs.length})
              </button>
            ` : ''}
            <button type="button" data-prior-open="${p.id}" class="px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-[#0f3b68] hover:bg-slate-200/70 rounded-lg transition-colors">
              فتح للتعديل
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  async function loadPatientPriorHistory(patientId, currentStudyId) {
    if (!patientId) {
      renderPriorStudiesHistory([], null);
      return;
    }
    try {
      const dossier = await RIS.getPatientHistory(patientId);
      if (String(state.selectedStudyId) !== String(currentStudyId)) return;
      const allStudies = Array.isArray(dossier.studies) ? dossier.studies : [];
      allStudies.forEach((item) => {
        if (!state.studiesMap.has(String(item.id))) {
          state.studiesMap.set(String(item.id), item);
        }
      });
      const priorOnly = allStudies.filter((item) => String(item.id) !== String(currentStudyId));
      renderPriorStudiesHistory(priorOnly, dossier.patient || null);
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      renderPriorStudiesHistory([], null);
    }
  }

  els.docPriorHistoryList?.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('button[data-prior-view]');
    if (viewBtn) {
      const prior = state.patientPriorStudies.find((item) => String(item.id) === String(viewBtn.dataset.priorView));
      if (prior) {
        RIS.openPriorReportModal(prior, {
          onInsertComparison: (priorStudy) => {
            const dateLabel = RIS.formatDateEn(priorStudy.created_at);
            const compHtml = `<p style="color:#142c57;"><b><u>COMPARISON:</u></b> Compared with prior ${RIS.escapeHtml(priorStudy.study_name)} (${RIS.escapeHtml(priorStudy.modality)}, Acc: ${RIS.escapeHtml(priorStudy.accession_number)}) dated ${RIS.escapeHtml(dateLabel)}.</p><p><br></p>`;
            insertHtmlAtEditorCursor(compHtml);
            RIS.showToast('تم إدراج مرجع المقارنة داخل التقرير الحالي', 'success', 2400);
          }
        });
      }
      return;
    }
    const imgBtn = e.target.closest('button[data-prior-images]');
    if (imgBtn) {
      const prior = state.patientPriorStudies.find((item) => String(item.id) === String(imgBtn.dataset.priorImages));
      if (prior && Array.isArray(prior.images) && prior.images.length) {
        RIS.openImageLightbox(prior.images, 0);
      }
      return;
    }
    const openBtn = e.target.closest('button[data-prior-open]');
    if (openBtn) {
      selectStudy(openBtn.dataset.priorOpen);
    }
  });

  async function loadSelectedStudyImages(studyId, silent = false) {
    if (!studyId) return;
    try {
      const data = await RIS.apiFetch(`/api/studies/${studyId}/images`);
      if (String(state.selectedStudyId) !== String(studyId)) return;
      els.docFolderPathLabel.textContent = data.folder || els.docFolderPathLabel.textContent;
      renderDocStudyImages(data.images || [], data.documents || [], Boolean(data.images_purged));
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'error');
    }
  }

  // ── Patient Prior Studies Archive (Pro Add-on) — doctor side viewer ──
  function isPriorArchiveLicensed() {
    return RIS.isFeatureLicensed ? RIS.isFeatureLicensed('prior_studies_archive') : false;
  }

  function syncPriorAttachmentsGate() {
    const licensed = isPriorArchiveLicensed();
    els.docPriorProLockedBtn.classList.toggle('hidden', licensed);
    if (!licensed) {
      els.docPriorAttachmentsList.innerHTML = '';
      els.docPriorAttachmentsBadge.classList.add('hidden');
      els.docPriorAttachmentsBadge.textContent = '0';
    }
    return licensed;
  }

  function formatPriorBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  }

  function renderPriorAttachmentsBadge() {
    const items = Array.isArray(state.priorAttachments) ? state.priorAttachments : [];
    els.docPriorAttachmentsBadge.textContent = String(items.length);
    els.docPriorAttachmentsBadge.classList.toggle('hidden', !items.length);
  }

  function renderPriorAttachments() {
    const items = Array.isArray(state.priorAttachments) ? state.priorAttachments : [];
    renderPriorAttachmentsBadge();
    if (!items.length) {
      els.docPriorAttachmentsList.innerHTML = `<div class="py-3 px-3 text-center border border-dashed border-slate-200 rounded-xl text-[11px] text-slate-400">لا توجد تحاليل أو أوراق سابقة مرفوعة لملف هذا المريض.</div>`;
      return;
    }
    els.docPriorAttachmentsList.innerHTML = items.map((item) => `
      <button type="button" data-prior-att-open="${item.id}" class="w-full text-right flex items-center justify-between gap-2 rounded-xl border ${item.is_image ? 'border-indigo-200 bg-indigo-50/50' : 'border-rose-200 bg-rose-50/50'} hover:border-indigo-400 px-3 py-2 transition-colors">
        <span class="min-w-0">
          <span class="block text-[11px] font-bold text-[#0f3b68] truncate">${RIS.escapeHtml(item.title)}</span>
          <span class="block text-[10px] text-slate-500 font-mono tabular-nums mt-0.5">${RIS.escapeHtml(item.category)} · ${formatPriorBytes(item.file_size)}</span>
        </span>
        <span class="text-[10px] font-bold shrink-0 ${item.is_image ? 'text-indigo-700' : 'text-rose-700'}">${item.is_image ? 'عرض' : 'PDF'}</span>
      </button>
    `).join('');
  }

  async function loadPriorAttachments(patientId, silent = true) {
    if (!patientId || !syncPriorAttachmentsGate()) return;
    try {
      const data = await RIS.apiFetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`);
      const selected = state.studiesMap.get(String(state.selectedStudyId));
      if (!selected || String(selected.patient_id) !== String(patientId)) return;
      state.priorAttachments = Array.isArray(data.attachments) ? data.attachments : [];
      renderPriorAttachments();
    } catch (err) {
      if (err && err.isNavigationAbort) return;
      if (!silent) RIS.showToast(err.message, 'warning');
    }
  }

  function closePriorViewer() {
    els.docPriorViewerModal.classList.add('hidden');
    els.docPriorViewerModal.classList.remove('flex');
    els.docPriorViewerImg.classList.add('hidden');
    els.docPriorViewerPdf.classList.add('hidden');
    els.docPriorViewerPdf.src = 'about:blank';
    state.priorViewerState = { zoom: 1, rotation: 0 };
  }

  function applyPriorViewerTransform() {
    const { zoom, rotation } = state.priorViewerState;
    els.docPriorViewerZoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    els.docPriorViewerImg.style.transform = `scale(${zoom}) rotate(${rotation}deg)`;
  }

  function openPriorAttachmentViewer(id) {
    const item = state.priorAttachments.find((att) => String(att.id) === String(id));
    if (!item) return;
    els.docPriorViewerTitle.textContent = `${item.title} · ${formatPriorBytes(item.file_size)}`;
    els.docPriorViewerDownload.href = item.download_url;
    state.priorViewerState = { zoom: 1, rotation: 0 };
    if (item.is_image) {
      els.docPriorViewerImg.src = item.url;
      els.docPriorViewerImg.alt = item.title;
      els.docPriorViewerImg.classList.remove('hidden');
      els.docPriorViewerPdf.classList.add('hidden');
      els.docPriorViewerPdf.src = 'about:blank';
      applyPriorViewerTransform();
    } else {
      els.docPriorViewerImg.classList.add('hidden');
      els.docPriorViewerImg.removeAttribute('src');
      els.docPriorViewerPdf.src = item.url;
      els.docPriorViewerPdf.classList.remove('hidden');
    }
    els.docPriorViewerModal.classList.remove('hidden');
    els.docPriorViewerModal.classList.add('flex');
  }

  function hydrateEditorFromSavedHtml(rawHtml) {
    els.reportEditor.removeAttribute('style');
    els.reportEditor.removeAttribute('dir');
    els.reportEditor.removeAttribute('data-single-page');
    const sanitized = RIS.sanitizeReportHtml(rawHtml || '');
    if (!sanitized) {
      els.reportEditor.innerHTML = '';
      return;
    }
    const probe = document.createElement('div');
    probe.innerHTML = sanitized;
    if (probe.children.length === 1 && probe.firstElementChild.tagName === 'DIV') {
      const rootDiv = probe.firstElementChild;
      const st = rootDiv.getAttribute('style');
      const dr = rootDiv.getAttribute('dir');
      const sp = rootDiv.getAttribute('data-single-page');
      if (st || dr || sp === '1') {
        if (st) els.reportEditor.setAttribute('style', st);
        if (dr) els.reportEditor.setAttribute('dir', dr);
        if (sp === '1') els.reportEditor.setAttribute('data-single-page', '1');
        els.reportEditor.innerHTML = rootDiv.innerHTML;
        if (els.reportEditor.style.fontSize && els.wordFontSize) {
          els.wordFontSize.value = els.reportEditor.style.fontSize;
        }
        if (els.reportEditor.style.lineHeight && els.wordLineHeight) {
          els.wordLineHeight.value = els.reportEditor.style.lineHeight;
        }
        return;
      }
    }
    els.reportEditor.innerHTML = sanitized;
  }

  // ─── Multi-Item Visit: one tab per study/service of the same visit ────
  function visitItemStatusLabel(status) {
    if (status === 'completed') return '✓ تقرير مكتمل ومعتمد';
    if (status === 'in_review') return 'قيد مراجعة الطبيب';
    if (status === 'ready_for_review') return 'جاهز للمراجعة';
    if (status === 'in_progress') return 'قيد الكتابة';
    if (status === 'cancelled') return 'ملغي';
    return 'بانتظار التقرير';
  }

  function renderVisitTabs(study) {
    const tabsEl = els.visitStudyTabs;
    const banner = els.visitActiveItemBanner;
    if (!tabsEl || !banner) return;
    const panel = document.getElementById('liveAlamalA4Sheet');
    const items = Array.isArray(study.visit_items) && study.visit_items.length > 1 ? study.visit_items : null;
    if (!items) {
      tabsEl.classList.add('hidden');
      banner.classList.add('hidden');
      tabsEl.innerHTML = '';
      if (panel) panel.removeAttribute('aria-labelledby');
      return;
    }
    // Polling/realtime refreshes rebuild these buttons: keep the keyboard
    // where it was, but only when focus is INSIDE the tablist — never
    // steal it from the report editor or any other control.
    const focusedTabId = tabsEl.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-visit-tab')
      : null;
    const activeIdx = items.findIndex((it) => String(it.id) === String(state.selectedStudyId));
    tabsEl.innerHTML = items.map((it, idx) => {
      const active = String(it.id) === String(state.selectedStudyId);
      const done = it.status === 'completed';
      const mark = done ? '✓' : (it.status === 'in_review' || it.status === 'ready_for_review') ? '◐' : '○';
      return `
        <button
          type="button"
          role="tab"
          id="visit-tab-${it.id}"
          aria-selected="${active}"
          aria-controls="liveAlamalA4Sheet"
          data-visit-tab="${it.id}"
          class="visit-tab-btn ${active ? 'is-active' : ''} ${done ? 'is-done' : ''}"
          title="${RIS.escapeHtml(it.study_name)} · ${RIS.escapeHtml(visitItemStatusLabel(it.status))}"
        >
          <span class="visit-tab-no">${idx + 1}.</span>
          <span class="visit-tab-name">${RIS.escapeHtml(it.study_name)}</span>
          <span class="visit-tab-type">${RIS.escapeHtml(it.modality)}</span>
          <span class="visit-tab-status">${mark}</span>
        </button>`;
    }).join('');
    tabsEl.classList.remove('hidden');
    if (focusedTabId) {
      const focusedAgain = tabsEl.querySelector(`[data-visit-tab="${focusedTabId}"]`);
      if (focusedAgain) focusedAgain.focus();
    }
    if (activeIdx < 0) {
      // The selected study is absent from the authoritative visit set
      // (e.g. it was cancelled while siblings stay live): its own report
      // is on screen, so never label the panel with — or show a banner
      // for — a sibling's identity.
      banner.classList.add('hidden');
      if (panel) panel.removeAttribute('aria-labelledby');
      return;
    }
    const active = items[activeIdx];
    // The report sheet is the tab panel: label it with the active tab.
    if (panel) panel.setAttribute('aria-labelledby', `visit-tab-${active.id}`);
    banner.classList.remove('hidden');
    if (els.visitActiveItemNo) els.visitActiveItemNo.textContent = `عنصر ${activeIdx + 1} من ${items.length}`;
    if (els.visitActiveItemName) els.visitActiveItemName.textContent = active.study_name || '—';
    if (els.visitActiveItemType) {
      const typeMeta = window.RISFacilityMode && window.RISFacilityMode.MODALITY_META ? window.RISFacilityMode.MODALITY_META[active.modality] : null;
      els.visitActiveItemType.textContent = (typeMeta && typeMeta.labelAr) ? typeMeta.labelAr : (active.modality || '—');
    }
    if (els.visitActiveItemStatus) els.visitActiveItemStatus.textContent = visitItemStatusLabel(active.status);
  }

  // Merge ONLY visit metadata into a cache entry. A tab-hydration detail
  // response that resolves after a successful save/list refresh must never
  // replace newer report_text, status or financials with older data.
  function mergeVisitMetadata(current, detail) {
    const ownStatus = current && current.status;
    const detailItems = Array.isArray(detail.visit_items)
      ? detail.visit_items.map((it) => (current && String(it.id) === String(current.id) && ownStatus ? { ...it, status: ownStatus } : it))
      : detail.visit_items;
    return {
      ...current,
      visit_items: detailItems,
      visit_totals: detail.visit_totals,
      visit_study_count: detail.visit_study_count ?? (current && current.visit_study_count),
      visit_study_names: detail.visit_study_names ?? (current && current.visit_study_names),
      visit_study_ids: detail.visit_study_ids ?? (current && current.visit_study_ids),
      visit_accession_number: detail.visit_accession_number ?? (current && current.visit_accession_number)
    };
  }
  window.RIS.mergeVisitMetadata = mergeVisitMetadata;

  function hydrateVisitTabs(study) {
    if (Array.isArray(study.visit_items) || Number(study.visit_study_count) < 2) return;
    RIS.apiFetch(`/api/studies/${encodeURIComponent(study.id)}`)
      .then((detail) => {
        if (!detail || String(state.selectedStudyId) !== String(study.id)) return;
        const fresh = mergeVisitMetadata(state.studiesMap.get(String(study.id)) || study, detail);
        state.studiesMap.set(String(fresh.id), fresh);
        renderVisitTabs(fresh);
      })
      .catch(() => { /* keep the row-level info only */ });
  }

  // Refresh the visit tabs/banner whenever the worklist refreshes (poll,
  // realtime, save/approval callbacks) so statuses never go stale.
  function syncVisitTabsForSelection() {
    if (!state.selectedStudyId) return;
    const sel = state.studiesMap.get(String(state.selectedStudyId));
    if (!sel) return;
    if (Array.isArray(sel.visit_items)) {
      renderVisitTabs(sel);
    } else if (Number(sel.visit_study_count) >= 2) {
      hydrateVisitTabs(sel);
    } else if (els.visitStudyTabs && !els.visitStudyTabs.classList.contains('hidden')) {
      // The visit collapsed to a single visible item (e.g. sibling
      // cancelled): drop the stale tabs/banner.
      renderVisitTabs(sel);
    }
  }

  // Monotonic token: a sibling fetch that resolves after newer navigation
  // (a cached row click or another tab) must not steal the selection.
  let visitNavSeq = 0;
  async function openVisitSibling(studyId) {
    const token = ++visitNavSeq;
    let target = state.studiesMap.get(String(studyId));
    if (!target) {
      try {
        target = await RIS.apiFetch(`/api/studies/${encodeURIComponent(studyId)}`);
      } catch (err) {
        RIS.showToast(err.message, 'error');
        return;
      }
      if (token !== visitNavSeq) return; // superseded by newer navigation
      state.studiesMap.set(String(target.id), target);
    }
    if (token !== visitNavSeq) return;
    selectStudy(target.id);
  }

  els.visitStudyTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-visit-tab]');
    if (!btn) return;
    if (String(btn.dataset.visitTab) === String(state.selectedStudyId)) return;
    void openVisitSibling(btn.dataset.visitTab);
  });

  function selectStudy(studyId) {
    if (state.selectedStudyId && String(state.selectedStudyId) !== String(studyId) && getSerializedReportHtml() !== state.editorBaseline
      && !window.confirm('توجد تعديلات غير محفوظة. احفظ المسودة أولاً، أو اضغط موافق لترك التعديلات والانتقال للحالة الأخرى.')) return;
    const study = state.studiesMap.get(String(studyId));
    if (!study) return;
    // Any accepted navigation invalidates in-flight sibling fetches so a
    // delayed response can never overwrite a newer selection.
    visitNavSeq += 1;
    state.selectedStudyId = study.id;
    // The permanent record entry point is tied to the SELECTED STUDY, not
    // to whether prior studies exist, so it stays reachable on a patient's
    // very first visit.
    document.getElementById('docRecordToolbar')?.classList.remove('hidden');
    renderVisitTabs(study);
    hydrateVisitTabs(study);
    state.selectedStudyImages = [];
    state.patientPriorStudies = [];
    // Show the doctor signature block in its real position on the A4 sheet
    state.signatureInserted = true;
    renderDocStudyDocuments([]);
    if (study.status === 'completed' && study.signed_by_name) {
      els.doctorSignatureInput.value = study.signed_by_name;
    } else if (state.signatureDrafts.has(String(study.id))) {
      els.doctorSignatureInput.value = state.signatureDrafts.get(String(study.id));
    }
    els.docPriorHistoryAlertBar.classList.add('hidden');
    els.docTabHistoryCount.textContent = '0';
    populateA4FromStudy(study);
    hydrateEditorFromSavedHtml(study.report_text || '');
    hydrateStructuredPanelsFromStudy(study);
    state.editorBaseline = getSerializedReportHtml();
    const firstDir = els.reportEditor.getAttribute('dir') || els.reportEditor.querySelector('[dir]')?.getAttribute('dir') || 'ltr';
    els.dirLtrBtn?.classList.toggle('is-active', firstDir !== 'rtl');
    els.dirRtlBtn?.classList.toggle('is-active', firstDir === 'rtl');
    populateTemplatesDropdown(study.modality);
    renderPaperSignature();
    renderWorklist();
    loadSelectedStudyImages(study.id, true);
    loadPatientPriorHistory(study.patient_id, study.id);
    state.priorAttachments = [];
    renderPriorAttachments();
    void loadPriorAttachments(study.patient_id, true);
    if (String(state.alertStudyId) === String(study.id)) {
      els.reviewAlertBanner.classList.add('hidden');
    }
    requestAnimationFrame(updatePaperScale);
    workflow.choose(study);
  }

  // ─── Doctor Unified Instant Search & Case ID Open ───────────────────────

  function renderDocSearchMatches(matches) {
    if (!matches.length) {
      els.docCaseLookupResults.classList.add('hidden');
      return;
    }
    els.docCaseLookupResults.innerHTML = matches.map((p) => `
      <button type="button" data-doc-case-pat="${p.id}" class="w-full text-right px-3 py-2.5 hover:bg-teal-900/50 transition-colors flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="font-mono font-extrabold text-teal-300">ID ${RIS.escapeHtml(p.patient_code)}</span>
            <span class="text-slate-600">·</span>
            <span class="font-bold text-white truncate">${RIS.escapeHtml(p.full_name)}</span>
          </div>
          ${p.phone ? `<div class="text-[10.5px] font-mono text-slate-400 mt-0.5">${RIS.escapeHtml(p.phone)}</div>` : ''}
        </div>
        <span class="text-[11px] font-mono text-slate-300 shrink-0">${p.study_count ?? p.studies_count ?? 0} فحص</span>
      </button>
    `).join('');
    els.docCaseLookupResults.classList.remove('hidden');
  }

  async function openDoctorDossier(dossier) {
    if (!dossier || !dossier.patient) return;
    const studies = Array.isArray(dossier.studies) ? dossier.studies : [];
    if (!studies.length) {
      RIS.showToast(`ملف الحالة ${dossier.patient.patient_code} (${dossier.patient.full_name}) لا يحتوي على فحوصات مسجلة بعد`, 'warning', 3500);
      return;
    }
    studies.forEach((s) => state.studiesMap.set(String(s.id), s));
    const targetId = dossier.matched_study_id || studies[0].id;
    selectStudy(targetId);
    const priorCount = Math.max(0, studies.length - 1);
    RIS.showToast(
      `تم فتح ملف الحالة ${dossier.patient.patient_code} (${dossier.patient.full_name})${priorCount > 0 ? ` — يتوفر ${priorCount} فحوصات سابقة للمقارنة` : ''}`,
      'success',
      4000
    );
  }

  // Live unified search: filters worklist immediately + shows global patient matches across DB
  els.docCaseLookupInput?.addEventListener('input', () => {
    const q = els.docCaseLookupInput.value.trim();
    state.docSearch = q;
    renderWorklist();

    clearTimeout(state.docLookupDebounce);
    if (q.length < 2) {
      els.docCaseLookupResults.classList.add('hidden');
      return;
    }
    state.docLookupDebounce = setTimeout(async () => {
      try {
        const patients = await RIS.apiFetch(`/api/patients?q=${encodeURIComponent(q)}`);
        if (els.docCaseLookupInput.value.trim() !== q) return;
        renderDocSearchMatches(Array.isArray(patients) ? patients.slice(0, 6) : []);
      } catch (_) {}
    }, 220);
  });

  els.docCaseLookupForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = els.docCaseLookupInput.value.trim();
    if (!q) {
      RIS.showToast('أدخل رقم الملف (Case ID) أو رقم الهاتف أو اسم المريض أولاً', 'warning');
      els.docCaseLookupInput.focus();
      return;
    }
    clearTimeout(state.docLookupDebounce);
    els.docCaseLookupBtn.disabled = true;
    try {
      const res = await RIS.lookupCaseById(q);
      if (res.multiple && Array.isArray(res.matches)) {
        renderDocSearchMatches(res.matches);
      } else {
        els.docCaseLookupResults.classList.add('hidden');
        els.docCaseLookupInput.value = '';
        state.docSearch = '';
        renderWorklist();
        await openDoctorDossier(res);
      }
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.docCaseLookupBtn.disabled = false;
    }
  });

  els.docCaseLookupResults?.addEventListener('click', async (e) => {
    const item = e.target.closest('button[data-doc-case-pat]');
    if (!item) return;
    try {
      const dossier = await RIS.getPatientHistory(item.dataset.docCasePat);
      els.docCaseLookupResults.classList.add('hidden');
      els.docCaseLookupInput.value = '';
      state.docSearch = '';
      renderWorklist();
      await openDoctorDossier(dossier);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  document.addEventListener('click', (e) => {
    if (!els.docCaseLookupResults.contains(e.target) && e.target !== els.docCaseLookupInput) {
      els.docCaseLookupResults.classList.add('hidden');
    }
  });

  // ─── Mini-Word Formatting Ribbon Toolbar Logic ──────────────────────────

  function syncToolbarActiveStates() {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode || !els.reportEditor.contains(sel.anchorNode)) return;
    document.querySelectorAll('.editor-tool[data-cmd]').forEach((btn) => {
      const cmd = btn.dataset.cmd;
      if (cmd === 'undo' || cmd === 'redo') return;
      try {
        const active = document.queryCommandState(cmd);
        btn.classList.toggle('is-active', Boolean(active));
      } catch (_) {}
    });
  }

  function applyStyleToWholeReport(styleProp, value, extraAttr) {
    if (!els.reportEditor.innerHTML.trim()) {
      els.reportEditor.style[styleProp] = value;
      return;
    }
    // Apply to top-level wrapper or wrap cleanly so inline formatting persists to DB, Print & PDF
    const children = Array.from(els.reportEditor.children);
    if (children.length === 1 && children[0].tagName === 'DIV' && children[0].dataset.reportWrap === '1') {
      children[0].style[styleProp] = value;
      if (extraAttr) children[0].setAttribute(extraAttr.name, extraAttr.value);
    } else {
      const wrapper = document.createElement('div');
      wrapper.dataset.reportWrap = '1';
      wrapper.style[styleProp] = value;
      if (extraAttr) wrapper.setAttribute(extraAttr.name, extraAttr.value);
      wrapper.innerHTML = els.reportEditor.innerHTML;
      els.reportEditor.innerHTML = '';
      els.reportEditor.appendChild(wrapper);
    }
    // Override nested conflicting inline values for uniform whole-report fit
    if (styleProp === 'lineHeight' || styleProp === 'fontSize') {
      els.reportEditor.querySelectorAll('*').forEach((node) => {
        if (node.dataset && node.dataset.reportWrap === '1') return;
        if (node.style && node.style[styleProp]) {
          node.style[styleProp] = value;
        }
      });
    }
  }

  document.querySelectorAll('.editor-tool').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.cmd;
      const val = btn.dataset.val || null;
      els.reportEditor.focus();
      try {
        document.execCommand('styleWithCSS', false, true);
      } catch (_) {}
      document.execCommand(cmd, false, val);
      syncToolbarActiveStates();
      requestAnimationFrame(updatePaperScale);
    });
  });

  // Apply Font Family to selection (or entire report body if no selection)
  els.wordFontFamily?.addEventListener('change', () => {
    const family = els.wordFontFamily.value;
    els.reportEditor.focus();
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && els.reportEditor.contains(sel.anchorNode)) {
      try {
        document.execCommand('styleWithCSS', false, true);
        document.execCommand('fontName', false, family);
      } catch (_) {
        applyStyleToWholeReport('fontFamily', family);
      }
    } else {
      els.reportEditor.style.fontFamily = family;
      applyStyleToWholeReport('fontFamily', family);
    }
    requestAnimationFrame(updatePaperScale);
  });

  // Apply Font Size (11pt–18pt) to selection or entire report body
  function applyWordFontSize(sizeValue, forceWholeReport = false) {
    els.reportEditor.focus();
    const sel = window.getSelection();
    if (!forceWholeReport && sel && !sel.isCollapsed && els.reportEditor.contains(sel.anchorNode)) {
      try {
        document.execCommand('styleWithCSS', false, false);
        document.execCommand('fontSize', false, '7');
        els.reportEditor.querySelectorAll('font[size="7"]').forEach((fontEl) => {
          const span = document.createElement('span');
          span.style.fontSize = sizeValue;
          span.innerHTML = fontEl.innerHTML;
          fontEl.replaceWith(span);
        });
      } catch (_) {
        applyStyleToWholeReport('fontSize', sizeValue);
      }
    } else {
      els.reportEditor.style.fontSize = sizeValue;
      applyStyleToWholeReport('fontSize', sizeValue);
    }
    els.wordFontSize.value = sizeValue;
    requestAnimationFrame(updatePaperScale);
  }

  els.wordFontSize?.addEventListener('change', () => {
    applyWordFontSize(els.wordFontSize.value, false);
  });

  // Apply Text Color (Black, Dark Navy, Abnormal Red, Clinical Teal, or custom picker)
  function applyTextColor(hexColor) {
    els.reportEditor.focus();
    try {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('foreColor', false, hexColor);
    } catch (_) {}
    els.wordTextColorInput.value = hexColor;
    requestAnimationFrame(updatePaperScale);
  }

  document.querySelectorAll('[data-text-color]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => applyTextColor(btn.dataset.textColor));
  });

  els.wordTextColorInput?.addEventListener('input', () => {
    applyTextColor(els.wordTextColorInput.value);
  });

  // Apply Highlight Color (transparent / yellow / peach / green)
  function applyHighlightColor(bgColor) {
    els.reportEditor.focus();
    try {
      document.execCommand('styleWithCSS', false, true);
      const ok = document.execCommand('hiliteColor', false, bgColor);
      if (!ok) document.execCommand('backColor', false, bgColor);
    } catch (_) {
      try { document.execCommand('backColor', false, bgColor); } catch (__) {}
    }
    requestAnimationFrame(updatePaperScale);
  }

  document.querySelectorAll('[data-highlight-color]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => applyHighlightColor(btn.dataset.highlightColor));
  });

  // Apply Text Direction (LTR for English / RTL for Arabic)
  function applyTextDirection(dir) {
    els.reportEditor.focus();
    const sel = window.getSelection();
    let targetBlock = null;
    if (sel && sel.rangeCount > 0 && els.reportEditor.contains(sel.anchorNode)) {
      let node = sel.anchorNode.nodeType === Node.TEXT_NODE ? sel.anchorNode.parentElement : sel.anchorNode;
      while (node && node !== els.reportEditor) {
        if (/^(P|DIV|H1|H2|H3|H4|LI|UL|OL)$/.test(node.tagName)) {
          targetBlock = node;
          break;
        }
        node = node.parentElement;
      }
    }

    if (targetBlock && (!sel || !sel.isCollapsed)) {
      targetBlock.setAttribute('dir', dir);
      targetBlock.style.direction = dir;
      targetBlock.style.textAlign = dir === 'rtl' ? 'right' : 'left';
    } else {
      els.reportEditor.setAttribute('dir', dir);
      els.reportEditor.style.direction = dir;
      applyStyleToWholeReport('direction', dir, { name: 'dir', value: dir });
      if (dir === 'rtl') {
        applyStyleToWholeReport('textAlign', 'right');
      } else {
        applyStyleToWholeReport('textAlign', 'left');
      }
    }

    els.dirLtrBtn?.classList.toggle('is-active', dir === 'ltr');
    els.dirRtlBtn?.classList.toggle('is-active', dir === 'rtl');
    requestAnimationFrame(updatePaperScale);
  }

  els.dirLtrBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  els.dirRtlBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  els.dirLtrBtn?.addEventListener('click', () => applyTextDirection('ltr'));
  els.dirRtlBtn?.addEventListener('click', () => applyTextDirection('rtl'));

  // Apply Line Height (1.0, 1.15, 1.5, 2.0) — persisted directly in saved HTML for print & PDF
  function applyLineHeight(lhValue) {
    els.reportEditor.style.lineHeight = lhValue;
    applyStyleToWholeReport('lineHeight', lhValue);
    els.wordLineHeight.value = lhValue;
    requestAnimationFrame(updatePaperScale);
  }

  els.wordLineHeight?.addEventListener('change', () => {
    applyLineHeight(els.wordLineHeight.value);
  });

  // Programmatic Single-Page Auto-Fit matching server report-documents.js
  function autoFitReportToSinglePage({ silent = false } = {}) {
    if (!els.reportEditor || !els.reportEditor.textContent.trim()) {
      if (!silent) RIS.showToast('اكتب نص التقرير أولاً لضبطه في صفحة واحدة.', 'warning');
      return { fontPt: 12, lineHeight: 1.5 };
    }
    const paper = RIS.getCenterSettings().report_paper_size === 'A5' ? 'A5' : 'A4';
    const maxDomH = (paper === 'A5' ? 210 : 297) * 96 / 25.4;

    els.reportEditor.setAttribute('data-single-page', '1');
    // Clear conflicting per-node fontSize/lineHeight overrides so uniform fit takes effect
    els.reportEditor.querySelectorAll('*').forEach((node) => {
      if (node.style) {
        node.style.removeProperty('font-size');
        node.style.removeProperty('line-height');
      }
    });

    const steps = [
      [12, 1.35],
      [11.5, 1.3],
      [11, 1.25],
      [10.5, 1.2],
      [10, 1.15],
      [9.5, 1.12],
      [9, 1.08],
      [8.5, 1.05],
      [8, 1.05],
      [7.5, 1.0],
      [7, 1.0]
    ];

    let chosen = steps[steps.length - 1];
    for (const [fPt, lh] of steps) {
      els.reportEditor.style.fontSize = `${fPt}pt`;
      els.reportEditor.style.lineHeight = String(lh);
      const rawDomH = els.liveAlamalA4Sheet.scrollHeight || 0;
      const domFits = rawDomH === 0 || rawDomH <= maxDomH;
      const srv = estimateServerPageOneMetrics(fPt, lh);
      if (domFits && !srv.serverOverflow) {
        chosen = [fPt, lh];
        break;
      }
    }

    const [finalPt, finalLh] = chosen;
    els.reportEditor.style.fontSize = `${finalPt}pt`;
    els.reportEditor.style.lineHeight = String(finalLh);
    if (els.wordFontSize) els.wordFontSize.value = `${finalPt}pt`;
    if (els.wordLineHeight) els.wordLineHeight.value = String(finalLh);

    updatePaperScale();
    checkPageOverflow();
    if (!silent) {
      RIS.showToast(`تم ضبط التقرير تلقائياً في صفحة ${paper} واحدة (الخط ${finalPt}pt · التباعد ${finalLh}) ✓`, 'success', 3200);
    }
    return { fontPt: finalPt, lineHeight: finalLh };
  }

  function ensureSinglePageFitBeforeFinalize({ silent = true } = {}) {
    if (!els.reportEditor || !els.reportEditor.textContent.trim()) return;
    const fitsNow = checkPageOverflow();
    if (!fitsNow) {
      autoFitReportToSinglePage({ silent });
    } else {
      els.reportEditor.setAttribute('data-single-page', '1');
      checkPageOverflow();
    }
  }

  els.autoFitSinglePageBtn?.addEventListener('click', () => autoFitReportToSinglePage({ silent: false }));
  els.toolbarAutoFitBtn?.addEventListener('click', () => autoFitReportToSinglePage({ silent: false }));

  // Overflow Banner 1-Click Quick-Fit Buttons
  els.quickFitLineHeightBtn?.addEventListener('click', () => {
    applyLineHeight('1.15');
    checkPageOverflow();
    RIS.showToast('تم تقليل تباعد السطور إلى 1.15 لملاءمة صفحة A4 واحدة', 'info', 2200);
  });

  els.quickFitFontSizeBtn?.addEventListener('click', () => {
    applyWordFontSize('10pt', true);
    checkPageOverflow();
    RIS.showToast('تم ضبط حجم الخط إلى 10pt لملاءمة صفحة A4 واحدة', 'info', 2200);
  });

  // Quick Medical Headings Insertion (Bold + Underline at cursor)
  document.querySelectorAll('[data-quick-section]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      const title = btn.dataset.quickSection;
      const blockHtml = `<h3>${RIS.escapeHtml(title)}</h3><p><br></p>`;
      insertHtmlAtEditorCursor(blockHtml);
    });
  });

  // Clear Formatting (strips messy copied styles/colors/fonts from selection or full report)
  els.clearFormatBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  els.clearFormatBtn?.addEventListener('click', () => {
    els.reportEditor.focus();
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && els.reportEditor.contains(sel.anchorNode)) {
      try { document.execCommand('removeFormat', false, null); } catch (_) {}
      try { document.execCommand('unlink', false, null); } catch (_) {}
      // Also strip residual inline styles from any selected spans/fonts
      const range = sel.getRangeAt(0);
      const frag = range.extractContents();
      const walker = document.createTreeWalker(frag, NodeFilter.SHOW_ELEMENT);
      const toClean = [];
      while (walker.nextNode()) toClean.push(walker.currentNode);
      for (const el of toClean) {
        el.removeAttribute('style');
        el.removeAttribute('color');
        el.removeAttribute('face');
        el.removeAttribute('size');
      }
      range.insertNode(frag);
      RIS.showToast('تم مسح التنسيق من النص المحدد', 'info', 2000);
    } else if (els.reportEditor.innerHTML.trim()) {
      els.reportEditor.querySelectorAll('*').forEach((el) => {
        el.removeAttribute('style');
        el.removeAttribute('color');
        el.removeAttribute('face');
        el.removeAttribute('size');
        el.removeAttribute('dir');
      });
      els.reportEditor.removeAttribute('style');
      els.reportEditor.removeAttribute('dir');
      els.wordFontFamily.value = "'Times New Roman', Times, serif";
      els.wordFontSize.value = '12pt';
      els.wordLineHeight.value = '1.5';
      els.dirLtrBtn?.classList.add('is-active');
      els.dirRtlBtn?.classList.remove('is-active');
      RIS.showToast('تم تنظيف جميع التنسيقات الزائدة في التقرير', 'info', 2200);
    }
    requestAnimationFrame(updatePaperScale);
  });

  // Track active cursor position inside #reportEditor so dropdown selection inserts at exact caret
  function saveEditorCursorPosition() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (els.reportEditor.contains(range.commonAncestorContainer)) {
      state.savedEditorRange = range.cloneRange();
      syncToolbarActiveStates();
    }
  }

  ['keyup', 'mouseup', 'focus', 'blur'].forEach((evName) => {
    els.reportEditor?.addEventListener(evName, saveEditorCursorPosition);
  });
  document.addEventListener('selectionchange', saveEditorCursorPosition);

  function insertHtmlAtEditorCursor(templateBody) {
    els.reportEditor.focus();
    const sel = window.getSelection();
    if (state.savedEditorRange && els.reportEditor.contains(state.savedEditorRange.commonAncestorContainer)) {
      const restored = state.savedEditorRange.cloneRange();
      restored.collapse(false);
      sel.removeAllRanges();
      sel.addRange(restored);
    } else if (sel && (!sel.rangeCount || !els.reportEditor.contains(sel.anchorNode))) {
      const endRange = document.createRange();
      endRange.selectNodeContents(els.reportEditor);
      endRange.collapse(false);
      sel.removeAllRanges();
      sel.addRange(endRange);
    }

    const inserted = document.execCommand('insertHTML', false, templateBody);
    if (!inserted) {
      els.reportEditor.insertAdjacentHTML('beforeend', templateBody);
    }
    saveEditorCursorPosition();
    requestAnimationFrame(updatePaperScale);
  }

  // The selected template is applied only after the doctor chooses an editor.
  els.templateBuiltInBtn?.addEventListener('click', async () => {
    const id = els.reportTemplateSelector.value;
    if (!state.selectedStudyId || !id) return RIS.showToast('اختر الحالة والقالب أولاً.', 'warning');
    try {
      const tpl = await RIS.apiFetch(`/api/report_templates/${encodeURIComponent(id)}`);
      insertHtmlAtEditorCursor(RIS.sanitizeReportHtml(tpl.template_body || ''));
      RIS.showToast('تم إدراج القالب في محرر النظام.', 'success');
    } catch (error) { RIS.showToast(error.message, 'error'); }
  });
  function triggerProtocolUri(protocolUrl) {
    window.__lastManzoumaProtocolUrl = protocolUrl;
    if (typeof window.__onManzoumaProtocolLaunch === 'function') {
      window.__onManzoumaProtocolLaunch(protocolUrl);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = protocolUrl;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  // Double-clicks are made safe by the helper's per-user exclusive lock:
  // the second click simply reports that a session is already running —
  // no daemon, no dedupe window, no guessing.
  async function launchZeroDownloadWord(options = {}) {
    const studyId = state.selectedStudyId;
    const study = studyId ? state.studiesMap.get(String(studyId)) : null;
    if (!studyId || !study) {
      RIS.showToast('اختر الحالة أولاً قبل فتح التقرير في Word.', 'warning');
      return;
    }
    if (window.RISFacilityMode && !window.RISFacilityMode.isWordHelperAllowed(null, study)) {
      els.reportEditor?.focus();
      return;
    }
    if (['completed', 'cancelled'].includes(study.status)) {
      RIS.showToast('التقرير معتمد أو ملغى؛ لا يمكن فتحه للتعديل.', 'warning');
      return;
    }
    const selectedTemplateId = options.templateId !== undefined
      ? options.templateId
      : (els.reportTemplateSelector?.value ? Number(els.reportTemplateSelector.value) : null);
    const signatureName = currentSignatureName();
    if (els.writeReportWordBtn) els.writeReportWordBtn.disabled = true;
    try {
      const launchData = await RIS.apiFetch(`/api/studies/${studyId}/word-launch-token`, {
        method: 'POST',
        body: {
          ...(selectedTemplateId ? { template_id: Number(selectedTemplateId) } : {}),
          ...(signatureName ? { signature_name: signatureName } : {})
        }
      });
      const params = new URLSearchParams({
        caseId: String(studyId),
        server: window.location.origin,
        token: launchData.token
      });
      if (selectedTemplateId) params.set('templateId', String(selectedTemplateId));
      if (options.forceTemplate) params.set('forceTemplate', '1');
      if (signatureName) params.set('signature', signatureName);
      const protocolUrl = `manzouma://open?${params.toString()}`;
      triggerProtocolUri(protocolUrl);
      RIS.showToast('جاري فتح التقرير مباشرة في Microsoft Word مع النافذة المرافقة الذكية…', 'info', 5500);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تشغيل فتح Word المباشر.', 'error');
    } finally {
      const locked = ['completed', 'cancelled'].includes(state.studiesMap.get(String(state.selectedStudyId))?.status);
      if (els.writeReportWordBtn) els.writeReportWordBtn.disabled = locked;
    }
  }

  function resolveClientViewerUrl(rawUrl) {
    if (!rawUrl) return '';
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const winHost = window.location.hostname;
      if ((parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        && winHost && winHost !== '127.0.0.1' && winHost !== 'localhost') {
        parsed.hostname = winHost;
      }
      return parsed.toString();
    } catch (_) {
      return rawUrl;
    }
  }

  els.viewPacsImagesBtn?.addEventListener('click', () => {
    const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    if (!study) {
      RIS.showToast('اختر الحالة أولاً لعرض الصور الطبية.', 'warning');
      return;
    }
    const rawViewer = study.pacs_viewer_url || study.pacs_ohif_url || study.pacs_stone_url || '';
    const viewerUrl = resolveClientViewerUrl(rawViewer);
    if (viewerUrl) {
      window.__lastOpenedPacsViewerUrl = viewerUrl;
      const opened = window.open(viewerUrl, 'ris_pacs_viewer', 'noopener');
      if (opened) {
        try { opened.opener = null; } catch (_) {}
      }
      return;
    }
    if (state.selectedStudyImages.length > 0) {
      RIS.openImageLightbox(state.selectedStudyImages, 0);
      return;
    }
    RIS.showToast('لم يتم ربط مستعرض PACS (OHIF / Stone) في إعدادات السيرفر (.env) بعد، ولا توجد صور مرفوعة محلياً.', 'warning', 4500);
  });

  async function focusSystemReportEditor(options = {}) {
    const chosenTpl = options.templateId || (els.reportTemplateSelector?.value ? Number(els.reportTemplateSelector.value) : null);
    if (chosenTpl && !els.reportEditor.textContent.trim()) {
      try {
        const tpl = await RIS.apiFetch(`/api/report_templates/${encodeURIComponent(chosenTpl)}`);
        insertHtmlAtEditorCursor(RIS.sanitizeReportHtml(tpl.template_body || ''));
      } catch (_) { /* ignore template prefetch error */ }
    }
    els.reportEditor?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    els.reportEditor?.focus();
  }

  function openFinalPdfForCurrentStudy() {
    const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    if (!study || study.status !== 'completed') return;
    RIS.openApprovedPrint(study);
  }

  els.writeReportWordBtn?.addEventListener('click', () => {
    const hasTpl = Boolean(els.reportTemplateSelector?.value);
    void launchZeroDownloadWord({ forceTemplate: hasTpl && !els.reportEditor.textContent.trim() });
  });
  document.getElementById('toolbarOpenWordBtn')?.addEventListener('click', () => {
    const hasTpl = Boolean(els.reportTemplateSelector?.value);
    void launchZeroDownloadWord({ forceTemplate: hasTpl && !els.reportEditor.textContent.trim() });
  });
  els.openSystemEditorBtn?.addEventListener('click', () => {
    void focusSystemReportEditor();
  });
  els.hdrPrintPdfBtn?.addEventListener('click', openFinalPdfForCurrentStudy);
  els.bottomPrintPdfBtn?.addEventListener('click', openFinalPdfForCurrentStudy);

  // ─── Fallback Drag-and-Drop Word (.docx) Import ─────────────────────────
  let wordImportBusy = false;
  window.__wordImportBusy = false;
  const WORD_IMPORT_TIMEOUT_MS = 120000;

  async function importDocxIntoEditor(file) {
    if (wordImportBusy) return RIS.showToast('جاري استيراد ملف Word؛ انتظر اكتماله.', 'warning');
    if (!file || !/\.docx$/i.test(file.name)) return RIS.showToast('اختر ملف .docx صالحاً.', 'warning');
    if (file.size > 10 * 1024 * 1024) return RIS.showToast('حجم ملف Word يجب ألا يزيد عن 10 ميجابايت.', 'warning');
    const studyId = state.selectedStudyId;
    if (!studyId) return RIS.showToast('اختر الحالة أولاً.', 'warning');
    const isLocked = () => ['completed', 'cancelled'].includes(state.studiesMap.get(String(studyId))?.status);
    if (isLocked()) return RIS.showToast('الحالة مقفلة؛ لا يمكن استبدال التقرير.', 'warning');
    wordImportBusy = true;
    window.__wordImportBusy = true;
    try {
      if (els.reportEditor.textContent.trim() && !(await RIS.showConfirmModal({
        title:'رفع ملف Word', message:'سيستبدل الملف نص المسودة الحالية. تأكد من حفظ أي تعديلات قبل المتابعة.', confirmLabel:'استيراد'
      }))) return;
      if (String(state.selectedStudyId) !== String(studyId) || isLocked()) {
        RIS.showToast('تغيرت الحالة أثناء التأكيد؛ اختر الحالة المطلوبة وأعد رفع الملف.', 'warning');
        return;
      }
      const form = new FormData(); form.append('document', file);
      const controller = new AbortController();
      let timer;
      let result;
      try {
        result = await Promise.race([
          RIS.apiFetch(`/api/studies/${studyId}/word-import`, {method:'POST', body:form, signal:controller.signal}),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('استغرق استيراد Word وقتاً طويلاً وانقطع الانتظار. قد يكون الخادم حفظ المسودة؛ أعد تحميل الحالة وتحقق من التقرير قبل إعادة المحاولة.'));
            }, WORD_IMPORT_TIMEOUT_MS);
          })
        ]);
      } finally { clearTimeout(timer); }
      // The word-import response carries no visit_* fields: preserve them
      // from the cached entry so the tabs/banner do not lose their data.
      const prevEntry = state.studiesMap.get(String(studyId)) || {};
      const visitFields = {};
      for (const visitKey of ['visit_items', 'visit_totals', 'visit_study_count', 'visit_study_names', 'visit_study_ids', 'visit_accession_number']) {
        if (prevEntry[visitKey] !== undefined) visitFields[visitKey] = prevEntry[visitKey];
      }
      state.studiesMap.set(String(studyId), { ...result.study, ...visitFields });
      if (String(state.selectedStudyId) === String(studyId)) {
        hydrateEditorFromSavedHtml(result.study.report_text || '');
        state.editorBaseline = getSerializedReportHtml();
        populateA4FromStudy(result.study);
        syncVisitTabsForSelection();
      }
      RIS.showToast(result.renderer === 'fallback'
        ? 'تم استيراد النص وتجهيز مسودة PDF بالتنسيق المبسط؛ راجع كل الصفحات قبل الاعتماد.'
        : 'تم استيراد التقرير وتجهيز مسودة الملف الموحد؛ راجعها قبل الاعتماد.', 'success', 6000);
    } catch (error) { RIS.showToast(error.message || 'تعذر استيراد Word', 'error', 6000); }
    finally {
      wordImportBusy = false;
      window.__wordImportBusy = false;
    }
  }

  // Keep scale height and page overflow warning updated while doctor types
  window.addEventListener('beforeunload', event => {
    if (state.selectedStudyId && getSerializedReportHtml() !== state.editorBaseline) { event.preventDefault(); event.returnValue = ''; }
  });
  els.reportEditor?.addEventListener('input', () => {
    checkPageOverflow();
    requestAnimationFrame(updatePaperScale);
  });

  // ─── Multi-Mode Clinical Studio (Lab · Clinic Rx · Physio · Polyclinic) ──

  const structuredEls = {
    polyclinicTabs: document.getElementById('polyclinicDeptTabs'),
    labPanel: document.getElementById('labStructuredPanel'),
    labSampleType: document.getElementById('labSampleTypeInput'),
    labComment: document.getElementById('labCommentInput'),
    labRowsTbody: document.getElementById('labRowsTbody'),
    addLabRowBtn: document.getElementById('addLabRowBtn'),
    clinicPanel: document.getElementById('clinicPrescriptionPanel'),
    clinicVitalBp: document.getElementById('clinicVitalBp'),
    clinicVitalPulse: document.getElementById('clinicVitalPulse'),
    clinicVitalTemp: document.getElementById('clinicVitalTemp'),
    clinicVitalWeight: document.getElementById('clinicVitalWeight'),
    clinicComplaint: document.getElementById('clinicComplaintInput'),
    clinicDiagnosis: document.getElementById('clinicDiagnosisInput'),
    clinicMedsTbody: document.getElementById('clinicMedsTbody'),
    clinicNotes: document.getElementById('clinicNotesInput'),
    clinicFollowUp: document.getElementById('clinicFollowUpInput'),
    addClinicMedBtn: document.getElementById('addClinicMedBtn'),
    printPrescriptionPdfBtn: document.getElementById('printPrescriptionPdfBtn'),
    physioPanel: document.getElementById('physioAssessmentPanel'),
    physioPackageBadge: document.getElementById('physioPackageSummaryBadge'),
    physioDiagnosis: document.getElementById('physioDiagnosisInput'),
    physioSessionLabel: document.getElementById('physioSessionLabelInput'),
    physioPainScale: document.getElementById('physioPainScaleInput'),
    physioPainBadge: document.getElementById('physioPainSeverityBadge'),
    physioPainBtns: document.getElementById('physioPainScaleBtns'),
    physioRom: document.getElementById('physioRomInput'),
    physioStrength: document.getElementById('physioStrengthInput'),
    physioDevices: document.getElementById('physioDevicesInput'),
    physioDeviceChips: document.getElementById('physioDeviceQuickChips'),
    physioExercises: document.getElementById('physioExercisesInput'),
    physioPlan: document.getElementById('physioPlanInput'),
    printPhysioReportPdfBtn: document.getElementById('printPhysioReportPdfBtn')
  };

  function resolveActiveDepartment(studyOverride) {
    const fm = RIS.facilityMode;
    if (!fm) return 'radiology';
    const cfg = fm.getModeConfig();
    const modeKey = cfg.mode || cfg.key || 'radiology';
    if (state.activeDept && (modeKey === 'polyclinic' || state.activeDept === modeKey)) {
      return state.activeDept;
    }
    const study = studyOverride || (state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null);
    if (study) return fm.resolveStudyDepartment(study);
    return modeKey === 'polyclinic' ? 'radiology' : modeKey;
  }

  function syncDoctorModeUI(studyOverride) {
    const fm = RIS.facilityMode;
    if (!fm) return;
    const cfg = fm.getModeConfig();
    const study = studyOverride || (state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null);
    const dept = resolveActiveDepartment(study) || 'radiology';

    // Filter worklist modality buttons to licensed modalities
    const allowedSet = new Set(cfg.modalities || []);
    let visibleCount = 0;
    document.querySelectorAll('#docModFilterGroup .doc-mod-btn').forEach((btn) => {
      const mod = btn.dataset.docMod || '';
      const visible = !mod || allowedSet.has(mod);
      btn.classList.toggle('hidden', !visible);
      if (visible) visibleCount += 1;
    });
    const filterGroup = document.getElementById('docModFilterGroup');
    if (filterGroup) {
      filterGroup.classList.toggle('hidden', visibleCount <= 2);
      filterGroup.style.gridTemplateColumns = `repeat(${Math.min(visibleCount, 4)}, minmax(0, 1fr))`;
    }

    // Polyclinic 4-department switcher
    if (structuredEls.polyclinicTabs) {
      structuredEls.polyclinicTabs.classList.toggle('hidden', (cfg.mode || cfg.key) !== 'polyclinic');
      structuredEls.polyclinicTabs.querySelectorAll('[data-dept-switch]').forEach((btn) => {
        const active = btn.dataset.deptSwitch === dept;
        btn.className = active
          ? 'px-3 py-1 rounded-lg font-bold bg-teal-600 text-white transition-colors'
          : 'px-3 py-1 rounded-lg font-bold bg-slate-800 text-slate-300 hover:text-white transition-colors';
      });
    }

    structuredEls.labPanel?.classList.toggle('hidden', dept !== 'lab');
    structuredEls.clinicPanel?.classList.toggle('hidden', dept !== 'clinic');
    structuredEls.physioPanel?.classList.toggle('hidden', dept !== 'physio');

    // PACS button is imaging-studies only; Word Helper buttons follow the license (all five modes) or Admin toggles
    const locked = Boolean(study && (study.status === 'completed' || study.status === 'cancelled'));
    if (typeof fm.applyDoctorModeUI === 'function') {
      fm.applyDoctorModeUI(document, null, study);
    }
    const safeDept = String(dept || 'radiology');
    const deptStudyContext = study || { modality: safeDept === 'radiology' ? 'X-Ray' : safeDept.toUpperCase() };
    const wordAllowed = fm.isWordHelperAllowed(null, deptStudyContext);
    const pacsAllowed = fm.isPacsAllowed(null, deptStudyContext);
    if (els.viewPacsImagesBtn) {
      els.viewPacsImagesBtn.classList.toggle('hidden', !pacsAllowed);
    }
    if (els.writeReportWordBtn) {
      els.writeReportWordBtn.classList.toggle('hidden', !wordAllowed || locked);
      els.writeReportWordBtn.disabled = !wordAllowed || locked || !study;
    }
    if (els.openSystemEditorBtn) {
      els.openSystemEditorBtn.classList.toggle('hidden', !wordAllowed || locked);
      els.openSystemEditorBtn.disabled = !wordAllowed || locked || !study;
    }
    const isStructuredDept = safeDept === 'lab' || safeDept === 'clinic' || safeDept === 'physio';
    const headingByDept = {
      radiology: 'RADIOLOGY REPORT',
      lab: 'LABORATORY REPORT',
      clinic: 'MEDICAL PRESCRIPTION & CONSULTATION',
      physio: 'PHYSIOTHERAPY & REHAB REPORT'
    };
    const a4HeadingEl = document.getElementById('a4ReportHeading');
    if (a4HeadingEl) a4HeadingEl.textContent = headingByDept[safeDept] || 'RADIOLOGY REPORT';
    document.getElementById('wordOnlyNoticeBar')?.classList.toggle('hidden', isStructuredDept);

    if (els.saveDraftBtn) {
      els.saveDraftBtn.classList.toggle('hidden', !isStructuredDept || locked);
      els.saveDraftBtn.disabled = !isStructuredDept || locked || !study;
    }
    if (els.directFinalizeReportBtn) {
      els.directFinalizeReportBtn.classList.toggle('hidden', !isStructuredDept || locked);
      els.directFinalizeReportBtn.disabled = !isStructuredDept || locked || !study;
    }
    setStructuredInputsDisabled(locked || !study);
  }

  function setStructuredInputsDisabled(disabled) {
    [structuredEls.labPanel, structuredEls.clinicPanel, structuredEls.physioPanel].forEach((panel) => {
      if (!panel) return;
      panel.querySelectorAll('input, select, textarea, button').forEach((ctrl) => {
        ctrl.disabled = Boolean(disabled);
      });
    });
  }

  function appendLabRow(row = {}) {
    if (!structuredEls.labRowsTbody) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="p-1.5"><input type="text" data-lab-field="test_name" value="${RIS.escapeHtml(row.test_name || '')}" placeholder="Test Name" class="atelier-input bg-white text-xs py-1"></td>
      <td class="p-1.5"><input type="text" data-lab-field="result" value="${RIS.escapeHtml(row.result || '')}" placeholder="Result" class="atelier-input bg-white text-xs py-1 text-center font-mono font-bold"></td>
      <td class="p-1.5">
        <select data-lab-field="flag" class="atelier-input bg-white text-xs py-1 text-center font-bold">
          <option value="normal"${(row.flag || 'normal') === 'normal' ? ' selected' : ''}>Normal</option>
          <option value="high"${row.flag === 'high' ? ' selected' : ''}>High ↑</option>
          <option value="low"${row.flag === 'low' ? ' selected' : ''}>Low ↓</option>
        </select>
      </td>
      <td class="p-1.5"><input type="text" data-lab-field="unit" value="${RIS.escapeHtml(row.unit || '')}" placeholder="Unit" class="atelier-input bg-white text-xs py-1 text-center font-mono"></td>
      <td class="p-1.5"><input type="text" data-lab-field="normal_range" value="${RIS.escapeHtml(row.normal_range || '')}" placeholder="Range" class="atelier-input bg-white text-xs py-1 text-center font-mono"></td>
      <td class="p-1.5 text-center"><button type="button" data-lab-del-row="1" class="text-rose-600 hover:text-rose-800 font-extrabold px-1.5">×</button></td>
    `;
    structuredEls.labRowsTbody.appendChild(tr);
  }

  function appendClinicMedRow(med = {}) {
    if (!structuredEls.clinicMedsTbody) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="p-1.5" dir="ltr"><input type="text" data-rx-field="drug_name" value="${RIS.escapeHtml(med.drug_name || med.name || '')}" placeholder="e.g. Augmentin 1g Tab" class="atelier-input bg-white text-xs py-1 font-bold"></td>
      <td class="p-1.5"><input type="text" data-rx-field="frequency" value="${RIS.escapeHtml(med.frequency || med.dosage || '')}" placeholder="قرص كل 12 ساعة بعد الأكل" class="atelier-input bg-white text-xs py-1"></td>
      <td class="p-1.5"><input type="text" data-rx-field="duration" value="${RIS.escapeHtml(med.duration || '')}" placeholder="7 أيام" class="atelier-input bg-white text-xs py-1 text-center"></td>
      <td class="p-1.5 text-center"><button type="button" data-rx-del-row="1" class="text-rose-600 hover:text-rose-800 font-extrabold px-1.5">×</button></td>
    `;
    structuredEls.clinicMedsTbody.appendChild(tr);
  }

  function updatePainScaleUI(val) {
    const num = val !== '' && val !== null && val !== undefined ? Number(val) : null;
    const valid = Number.isFinite(num) && num >= 1 && num <= 10 ? Math.round(num) : null;
    if (structuredEls.physioPainScale) structuredEls.physioPainScale.value = valid ? String(valid) : '';
    if (structuredEls.physioPainBadge) {
      if (!valid) {
        structuredEls.physioPainBadge.textContent = 'غير محدد';
        structuredEls.physioPainBadge.className = 'px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-bold';
      } else if (valid <= 3) {
        structuredEls.physioPainBadge.textContent = `${valid}/10 — ألم خفيف`;
        structuredEls.physioPainBadge.className = 'px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-extrabold';
      } else if (valid <= 6) {
        structuredEls.physioPainBadge.textContent = `${valid}/10 — ألم متوسط`;
        structuredEls.physioPainBadge.className = 'px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[11px] font-extrabold';
      } else {
        structuredEls.physioPainBadge.textContent = `${valid}/10 — ألم شديد`;
        structuredEls.physioPainBadge.className = 'px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[11px] font-extrabold';
      }
    }
    structuredEls.physioPainBtns?.querySelectorAll('[data-pain-val]').forEach((btn) => {
      const bVal = btn.dataset.painVal;
      const isSelected = valid && String(valid) === bVal;
      btn.classList.toggle('ring-2', Boolean(isSelected));
      btn.classList.toggle('ring-[#0B1F3A]', Boolean(isSelected));
      btn.classList.toggle('scale-105', Boolean(isSelected));
    });
  }

  function collectLabClinicalData() {
    const rows = [];
    structuredEls.labRowsTbody?.querySelectorAll('tr').forEach((tr) => {
      const test_name = tr.querySelector('[data-lab-field="test_name"]')?.value?.trim() || '';
      const result = tr.querySelector('[data-lab-field="result"]')?.value?.trim() || '';
      const flag = tr.querySelector('[data-lab-field="flag"]')?.value || 'normal';
      const unit = tr.querySelector('[data-lab-field="unit"]')?.value?.trim() || '';
      const normal_range = tr.querySelector('[data-lab-field="normal_range"]')?.value?.trim() || '';
      if (test_name || result) rows.push({ test_name, result, flag, unit, normal_range });
    });
    return {
      department: 'lab',
      sample_type: structuredEls.labSampleType?.value?.trim() || '',
      lab_comment: structuredEls.labComment?.value?.trim() || '',
      lab_rows: rows
    };
  }

  function collectClinicClinicalData() {
    const medications = [];
    structuredEls.clinicMedsTbody?.querySelectorAll('tr').forEach((tr) => {
      const drug_name = tr.querySelector('[data-rx-field="drug_name"]')?.value?.trim() || '';
      const frequency = tr.querySelector('[data-rx-field="frequency"]')?.value?.trim() || '';
      const duration = tr.querySelector('[data-rx-field="duration"]')?.value?.trim() || '';
      if (drug_name || frequency || duration) medications.push({ drug_name, frequency, duration });
    });
    return {
      department: 'clinic',
      vitals: {
        bp: structuredEls.clinicVitalBp?.value?.trim() || '',
        pulse: structuredEls.clinicVitalPulse?.value?.trim() || '',
        temp: structuredEls.clinicVitalTemp?.value?.trim() || '',
        weight: structuredEls.clinicVitalWeight?.value?.trim() || ''
      },
      chief_complaint: structuredEls.clinicComplaint?.value?.trim() || '',
      diagnosis: structuredEls.clinicDiagnosis?.value?.trim() || '',
      medications,
      clinical_notes: structuredEls.clinicNotes?.value?.trim() || '',
      follow_up: structuredEls.clinicFollowUp?.value?.trim() || ''
    };
  }

  function collectPhysioClinicalData() {
    const painRaw = structuredEls.physioPainScale?.value?.trim() || '';
    const painNum = painRaw ? Number(painRaw) : null;
    return {
      department: 'physio',
      physio_diagnosis: structuredEls.physioDiagnosis?.value?.trim() || '',
      session_label: structuredEls.physioSessionLabel?.value?.trim() || '',
      pain_scale: Number.isFinite(painNum) && painNum >= 1 && painNum <= 10 ? painNum : null,
      rom: structuredEls.physioRom?.value?.trim() || '',
      muscle_strength: structuredEls.physioStrength?.value?.trim() || '',
      devices_used: structuredEls.physioDevices?.value?.trim() || '',
      exercises: structuredEls.physioExercises?.value?.trim() || '',
      progress_plan: structuredEls.physioPlan?.value?.trim() || ''
    };
  }

  function collectActiveClinicalData() {
    const dept = resolveActiveDepartment();
    if (dept === 'lab') return collectLabClinicalData();
    if (dept === 'clinic') return collectClinicClinicalData();
    if (dept === 'physio') return collectPhysioClinicalData();
    return null;
  }

  function syncStructuredPanelToEditor(dept) {
    if (!RIS.facilityMode || !state.selectedStudyId) return;
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (!study || study.status === 'completed' || study.status === 'cancelled') return;
    let html = '';
    if (dept === 'lab') html = RIS.facilityMode.buildLabReportHtml(collectLabClinicalData());
    else if (dept === 'clinic') html = RIS.facilityMode.buildClinicPrescriptionHtml(collectClinicClinicalData());
    else if (dept === 'physio') html = RIS.facilityMode.buildPhysioReportHtml(collectPhysioClinicalData());
    if (html) {
      hydrateEditorFromSavedHtml(html);
      requestAnimationFrame(updatePaperScale);
    }
  }

  function parseStudyClinicalData(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw) || {}; } catch { return {}; }
  }

  function hydrateStructuredPanelsFromStudy(study) {
    const fm = RIS.facilityMode;
    const cd = parseStudyClinicalData(study?.clinical_data);
    state.activeDept = fm ? fm.resolveStudyDepartment(study) : 'radiology';

    // Hydrate Lab
    if (structuredEls.labSampleType) structuredEls.labSampleType.value = cd.sample_type || '';
    if (structuredEls.labComment) structuredEls.labComment.value = cd.lab_comment || '';
    if (structuredEls.labRowsTbody) {
      structuredEls.labRowsTbody.innerHTML = '';
      const rows = Array.isArray(cd.lab_rows) && cd.lab_rows.length ? cd.lab_rows : [{}];
      rows.forEach((r) => appendLabRow(r));
    }

    // Hydrate Clinic
    const vitals = cd.vitals && typeof cd.vitals === 'object' ? cd.vitals : {};
    if (structuredEls.clinicVitalBp) structuredEls.clinicVitalBp.value = vitals.bp || '';
    if (structuredEls.clinicVitalPulse) structuredEls.clinicVitalPulse.value = vitals.pulse || '';
    if (structuredEls.clinicVitalTemp) structuredEls.clinicVitalTemp.value = vitals.temp || '';
    if (structuredEls.clinicVitalWeight) structuredEls.clinicVitalWeight.value = vitals.weight || '';
    if (structuredEls.clinicComplaint) structuredEls.clinicComplaint.value = cd.chief_complaint || '';
    if (structuredEls.clinicDiagnosis) structuredEls.clinicDiagnosis.value = cd.diagnosis || '';
    if (structuredEls.clinicNotes) structuredEls.clinicNotes.value = cd.clinical_notes || cd.clinic_notes || '';
    if (structuredEls.clinicFollowUp) structuredEls.clinicFollowUp.value = cd.follow_up || '';
    if (structuredEls.clinicMedsTbody) {
      structuredEls.clinicMedsTbody.innerHTML = '';
      const meds = Array.isArray(cd.medications) && cd.medications.length ? cd.medications : [{}];
      meds.forEach((m) => appendClinicMedRow(m));
    }

    // Hydrate Physio
    const pkgTotal = Number(study?.package_total_sessions) || 0;
    const pkgUsed = Number(study?.package_used_sessions) || 0;
    const pkgRem = Number(study?.package_remaining_sessions) || 0;
    if (structuredEls.physioPackageBadge) {
      if (pkgTotal > 0) {
        structuredEls.physioPackageBadge.textContent = `باقة ${study.package_code || ''} · متبقي ${pkgRem} من ${pkgTotal} جلسة`;
        structuredEls.physioPackageBadge.classList.remove('hidden');
      } else {
        structuredEls.physioPackageBadge.classList.add('hidden');
      }
    }
    const defaultSessionLabel = pkgTotal > 0 ? `جلسة ${pkgUsed} من ${pkgTotal}` : '';
    if (structuredEls.physioDiagnosis) structuredEls.physioDiagnosis.value = cd.physio_diagnosis || cd.diagnosis || '';
    if (structuredEls.physioSessionLabel) structuredEls.physioSessionLabel.value = cd.session_label || cd.physio_session_label || defaultSessionLabel;
    updatePainScaleUI(cd.pain_scale ?? cd.physio_pain_scale);
    if (structuredEls.physioRom) structuredEls.physioRom.value = cd.rom || cd.physio_rom || '';
    if (structuredEls.physioStrength) structuredEls.physioStrength.value = cd.muscle_strength || cd.physio_muscle_strength || '';
    const devicesVal = Array.isArray(cd.devices_used) ? cd.devices_used.join(' · ') : (cd.devices_used || cd.physio_devices || '');
    if (structuredEls.physioDevices) structuredEls.physioDevices.value = devicesVal;
    if (structuredEls.physioExercises) structuredEls.physioExercises.value = cd.exercises || cd.physio_exercises || '';
    if (structuredEls.physioPlan) structuredEls.physioPlan.value = cd.progress_plan || cd.physio_plan || '';

    syncDoctorModeUI(study);
  }

  // Wire Polyclinic department tabs & Structured Studio listeners
  structuredEls.polyclinicTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dept-switch]');
    if (!btn) return;
    state.activeDept = btn.dataset.deptSwitch;
    syncDoctorModeUI();
  });

  structuredEls.addLabRowBtn?.addEventListener('click', () => {
    appendLabRow({});
    syncStructuredPanelToEditor('lab');
  });
  structuredEls.labPanel?.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-lab-panel]');
    if (presetBtn && RIS.facilityMode?.LAB_PRESET_PANELS?.[presetBtn.dataset.labPanel]) {
      const rows = RIS.facilityMode.LAB_PRESET_PANELS[presetBtn.dataset.labPanel];
      if (structuredEls.labRowsTbody?.children.length === 1) {
        const firstName = structuredEls.labRowsTbody.querySelector('[data-lab-field="test_name"]')?.value?.trim();
        if (!firstName) structuredEls.labRowsTbody.innerHTML = '';
      }
      rows.forEach((r) => appendLabRow(r));
      syncStructuredPanelToEditor('lab');
      return;
    }
    const delBtn = e.target.closest('[data-lab-del-row]');
    if (delBtn) {
      delBtn.closest('tr')?.remove();
      syncStructuredPanelToEditor('lab');
    }
  });
  structuredEls.labPanel?.addEventListener('input', (e) => {
    const row = e.target && e.target.closest ? e.target.closest('tr') : null;
    if (row && RIS.facilityMode && typeof RIS.facilityMode.evaluateLabFlag === 'function') {
      const resVal = row.querySelector('[data-lab-field="result"]')?.value || '';
      const refVal = row.querySelector('[data-lab-field="ref_range"]')?.value || '';
      const flagSel = row.querySelector('[data-lab-field="flag"]');
      const autoFlag = RIS.facilityMode.evaluateLabFlag(resVal, refVal);
      if (flagSel && autoFlag && ['normal', 'high', 'low'].includes(autoFlag)) {
        flagSel.value = autoFlag;
      }
    }
    syncStructuredPanelToEditor('lab');
  });
  structuredEls.labPanel?.addEventListener('change', () => syncStructuredPanelToEditor('lab'));

  structuredEls.addClinicMedBtn?.addEventListener('click', () => {
    appendClinicMedRow({});
    syncStructuredPanelToEditor('clinic');
  });
  structuredEls.clinicPanel?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-rx-del-row]');
    if (delBtn) {
      delBtn.closest('tr')?.remove();
      syncStructuredPanelToEditor('clinic');
    }
  });
  structuredEls.clinicPanel?.addEventListener('input', () => syncStructuredPanelToEditor('clinic'));

  structuredEls.physioPainBtns?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pain-val]');
    if (!btn) return;
    updatePainScaleUI(btn.dataset.painVal);
    syncStructuredPanelToEditor('physio');
  });
  structuredEls.physioDeviceChips?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-physio-chip]');
    if (!chip || !structuredEls.physioDevices) return;
    const label = chip.dataset.physioChip;
    const cur = structuredEls.physioDevices.value.trim();
    if (!cur) structuredEls.physioDevices.value = label;
    else if (!cur.includes(label)) structuredEls.physioDevices.value = `${cur} + ${label}`;
    syncStructuredPanelToEditor('physio');
  });
  structuredEls.physioPanel?.addEventListener('input', () => syncStructuredPanelToEditor('physio'));

  // ─── Save Draft, Approve, Print A4 & Unified Case PDF ───────────────────

  function getSerializedReportHtml() {
    const inner = els.reportEditor.innerHTML || '';
    if (!inner.trim()) return '';
    const edStyle = els.reportEditor.getAttribute('style') || '';
    const edDir = els.reportEditor.getAttribute('dir') || '';
    const singlePage = els.reportEditor.getAttribute('data-single-page') === '1';
    if (edStyle || edDir || singlePage) {
      const spAttr = singlePage ? ' data-single-page="1"' : '';
      const dirAttr = edDir ? ` dir="${RIS.escapeHtml(edDir)}"` : '';
      const styleAttr = edStyle ? ` style="${RIS.escapeHtml(edStyle)}"` : '';
      return RIS.sanitizeReportHtml(`<div${spAttr}${dirAttr}${styleAttr}>${inner}</div>`);
    }
    return RIS.sanitizeReportHtml(inner);
  }

  function syncApprovedPdfButton() {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    const isCompleted = study?.status === 'completed';
    const url = isCompleted ? RIS.approvedPrintUrl(study) : '';
    if (els.unifiedPreviewLink) {
      els.unifiedPreviewLink.textContent = 'طباعة PDF';
      els.unifiedPreviewLink.classList.toggle('hidden', !isCompleted || !url);
      if (isCompleted && url) els.unifiedPreviewLink.href = url;
      else els.unifiedPreviewLink.removeAttribute('href');
    }
    const pdfWrap = document.getElementById('completedPdfPreviewWrap');
    const pdfFrame = document.getElementById('completedPdfPreviewFrame');
    const paperOuter = document.getElementById('paperScaleOuter');
    if (pdfWrap && pdfFrame) {
      if (isCompleted && url) {
        pdfWrap.classList.remove('hidden');
        if (pdfFrame.dataset.loadedUrl !== url) {
          pdfFrame.src = url;
          pdfFrame.dataset.loadedUrl = url;
        }
        paperOuter?.classList.add('hidden');
      } else {
        pdfWrap.classList.add('hidden');
        pdfFrame.removeAttribute('src');
        delete pdfFrame.dataset.loadedUrl;
        paperOuter?.classList.remove('hidden');
      }
    }
  }

  document.getElementById('togglePdfVsTextBtn')?.addEventListener('click', () => {
    const pdfFrame = document.getElementById('completedPdfPreviewFrame');
    const paperOuter = document.getElementById('paperScaleOuter');
    const btn = document.getElementById('togglePdfVsTextBtn');
    if (!pdfFrame || !paperOuter) return;
    const showingPdf = !pdfFrame.classList.contains('hidden');
    pdfFrame.classList.toggle('hidden', showingPdf);
    paperOuter.classList.toggle('hidden', !showingPdf);
    if (btn) btn.textContent = showingPdf ? 'عرض ملف PDF' : 'عرض نص التقرير';
  });

  async function persistReport(targetStatus, { forceApprove = false } = {}) {
    if (!state.selectedStudyId) {
      RIS.showToast('اختر حالة أولاً قبل الحفظ', 'warning');
      return;
    }
    const plain = els.reportEditor.textContent.trim();
    if (targetStatus === 'completed' && !plain) {
      RIS.showToast('لا يمكن اعتماد تقرير فارغ — اكتب التقرير أو أدرج قالباً أولاً', 'warning');
      return;
    }

    const sanitized = getSerializedReportHtml();
    els.approveReportBtn.disabled = true;
    els.saveDraftBtn.disabled = true;

    try {
      const body = {
        report_text: sanitized,
        status: targetStatus,
        expected_report_text: state.editorBaseline,
        signature_name: currentSignatureName(),
        ...(forceApprove ? { force_approve: true } : {})
      };
      const clinicalPayload = collectActiveClinicalData();
      if (clinicalPayload) body.clinical_data = clinicalPayload;
      const updated = await RIS.apiFetch(`/api/studies/${state.selectedStudyId}/report`, {
        method: 'PUT',
        body
      });
      if (updated && updated.queued_offline) {
        return;
      }
      state.studiesMap.set(String(updated.id), updated);
      if (String(state.selectedStudyId) === String(updated.id)) {
        hydrateEditorFromSavedHtml(updated.report_text || '');
        state.editorBaseline = getSerializedReportHtml();
        if (updated.status === 'completed') state.signatureInserted = true;
        populateA4FromStudy(updated);
        hydrateStructuredPanelsFromStudy(updated);
        renderPaperSignature();
      }
      RIS.showToast(
        targetStatus === 'completed'
          ? 'تم توقيع التقرير وتجهيز الملف الموحد للاستقبال.'
          : 'تم حفظ المسودة بنجاح',
        'success'
      );
      await loadStudies(true);
    } catch (err) {
      if (err && err.code === 'CLINICAL_GUARD_WARNING' && !forceApprove && targetStatus === 'completed') {
        const proceed = await RIS.showConfirmModal({
          title: 'تنبيه الحارس السريري الذكي',
          message: err.message,
          confirmLabel: 'تأكيد الاعتماد يدوياً',
          cancelLabel: 'مراجعة التقرير',
          dangerous: true
        });
        if (proceed) {
          await persistReport(targetStatus, { forceApprove: true });
        }
        return;
      }
      RIS.showToast(err.message, 'error');
    } finally {
      const locked = state.studiesMap.get(String(state.selectedStudyId))?.status === 'completed';
      els.approveReportBtn.disabled = locked;
      els.saveDraftBtn.disabled = locked;
    }
  }

  // ─── Smart Text Macros (.norm, .cxr, .usabd, .labok, .rxok + personal templates) ─
  const BUILTIN_SMART_MACROS = {
    '.norm': 'No significant abnormality detected. Conclusion: Normal study.',
    '.cxr': 'Both lung fields are clear. Normal cardiothoracic ratio. No pleural effusion. Conclusion: Normal chest X-ray.',
    '.usabd': 'Liver, gallbladder, spleen, pancreas and both kidneys appear normal in size and echotexture. Conclusion: Normal abdominal ultrasound.',
    '.labok': 'All tested parameters are within normal reference intervals.',
    '.rxok': 'الالتزام بالجرعة الموصوفة والمتابعة خلال أسبوعين.'
  };

  function resolveSmartMacroExpansion(token) {
    const lower = String(token || '').trim().toLowerCase();
    if (!lower.startsWith('.') || lower.length < 2) return '';
    if (BUILTIN_SMART_MACROS[lower]) return BUILTIN_SMART_MACROS[lower];
    for (const tpl of state.templates || []) {
      const title = String(tpl.title || '').trim().toLowerCase();
      if (title === lower || title.startsWith(`${lower} `)) {
        return String(tpl.template_body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  }

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab' && ev.key !== ' ') return;
    const target = ev.target;
    if (!target || !(target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && target.type === 'text'))) return;
    const pos = target.selectionStart;
    if (typeof pos !== 'number' || pos !== target.selectionEnd) return;
    const before = target.value.slice(0, pos);
    const match = before.match(/(^|\s)(\.[a-zA-Z0-9_\u0600-\u06FF]{2,24})$/);
    if (!match) return;
    const token = match[2];
    const expansion = resolveSmartMacroExpansion(token);
    if (!expansion) return;
    ev.preventDefault();
    const startIdx = pos - token.length;
    const after = target.value.slice(pos);
    const suffix = ev.key === ' ' ? ' ' : '';
    target.value = `${target.value.slice(0, startIdx)}${expansion}${suffix}${after}`;
    const nextPos = startIdx + expansion.length + suffix.length;
    target.setSelectionRange(nextPos, nextPos);
    target.dispatchEvent(new Event('input', { bubbles: true }));
    RIS.showToast(`تم توسيع الاختصار ${token}`, 'info', 1800);
  });

  els.saveDraftBtn?.addEventListener('click', () => persistReport('in_progress'));
  const workflow = window.RISDoctorWorkflow.create({
    current: () => state.studiesMap.get(String(state.selectedStudyId)),
    html: getSerializedReportHtml,
    clinicalData: collectActiveClinicalData,
    baseline: () => state.editorBaseline,
    signature: currentSignatureName,
    ensureSinglePageFit: ensureSinglePageFitBeforeFinalize,
    openDirectWord: (opts) => launchZeroDownloadWord(opts),
    onSystemEditor: (opts) => focusSystemReportEditor(opts),
    getTemplates: () => state.templates,
    onApproved: async updated => {
      state.studiesMap.set(String(updated.id), updated);
      if (String(state.selectedStudyId) === String(updated.id)) {
        hydrateEditorFromSavedHtml(updated.report_text || '');
        state.editorBaseline = getSerializedReportHtml();
        state.signatureInserted = true;
        populateA4FromStudy(updated);
        hydrateStructuredPanelsFromStudy(updated);
        renderPaperSignature();
      }
      await loadStudies(true);
    }
  });
  els.approveReportBtn?.addEventListener('click', workflow.review);
  els.directFinalizeReportBtn?.addEventListener('click', workflow.finalizeDirect);
  structuredEls.printPrescriptionPdfBtn?.addEventListener('click', workflow.finalizeDirect);
  structuredEls.printPhysioReportPdfBtn?.addEventListener('click', workflow.finalizeDirect);
  els.docQueueOutboxBtn?.addEventListener('click', async () => {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (!study) return;
    try {
      const res = await RIS.queueApprovedPdfToWhatsAppOutbox(study, { recipient: 'patient' });
      if (res) RIS.showToast(res.duplicate ? 'التقرير موجود مسبقاً في صندوق واتساب.' : 'تمت إضافة ملف PDF النهائي لصندوق واتساب المؤجل.', 'success');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر الإضافة لصندوق واتساب.', 'error');
    }
  });

  // ─── Worklist Filters & Selection ───────────────────────────────────────

  els.worklistContainer?.addEventListener('click', (e) => {
    const item = e.target.closest('button[data-study-id]');
    if (!item) return;
    selectStudy(item.dataset.studyId);
  });

  if (window.RISDoctorWorkflow && typeof window.RISDoctorWorkflow.bindDateFilterToolbar === 'function') {
    window.RISDoctorWorkflow.bindDateFilterToolbar({
      root: document,
      initialFilter: state.docDateFilter,
      onChange: ({ dateFilter, customDate }) => {
        state.docDateFilter = dateFilter;
        state.docCustomDate = customDate;
        loadStudies(true);
      }
    });
  }

  document.querySelectorAll('.doc-mod-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.docModalityFilter = btn.dataset.docMod;
      document.querySelectorAll('.doc-mod-btn').forEach((b) => {
        const active = b.dataset.docMod === state.docModalityFilter;
        b.className = active
          ? 'doc-mod-btn py-1 text-[11px] font-bold rounded-lg bg-teal-600 text-white'
          : 'doc-mod-btn py-1 text-[11px] font-medium rounded-lg text-slate-400 hover:text-white';
      });
      renderWorklist();
      loadStudies(true);
    });
  });

  els.docStatusFilter?.addEventListener('change', () => {
    state.docStatusFilter = els.docStatusFilter.value;
    loadStudies(true);
  });

  els.topRefreshBtn?.addEventListener('click', () => {
    loadStudies();
    RIS.showToast('تم تحديث قائمة الحالات', 'info', 1800);
  });

  // ─── Side Images Gallery Upload & Lightbox ──────────────────────────────

  async function handleDocImageUpload(fileList) {
    const studyId = state.selectedStudyId;
    if (!studyId || !fileList || !fileList.length) return;

    els.docUploadProgressWrap.classList.remove('hidden');
    els.docUploadProgressBar.style.width = '0%';
    els.docUploadProgressPct.textContent = '0%';
    els.docUploadProgressLabel.textContent = `جاري رفع ${fileList.length} ملف (صور / PDF) لمجلد الحالة...`;

    try {
      const result = await RIS.uploadStudyImagesWithProgress(studyId, fileList, (pct) => {
        els.docUploadProgressBar.style.width = `${pct}%`;
        els.docUploadProgressPct.textContent = `${pct}%`;
      });
      renderDocStudyImages(result.images || [], Array.isArray(result.documents) ? result.documents : undefined);
      if (!state.sidePanelOpen) setSidePanelOpen(true);
      RIS.showToast(
        result.message || `تم رفع ${(result.uploaded || []).length} ملف بنجاح وظهرت لحظياً في الريسبشن`,
        'success',
        4000
      );
      await loadStudies(true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.docImageFileInput.value = '';
      setTimeout(() => {
        els.docUploadProgressWrap.classList.add('hidden');
      }, 900);
    }
  }

  function triggerAttachmentPicker() {
    if (!state.selectedStudyId) {
      RIS.showToast('اختر الحالة أولاً لإرفاق الصور أو ملفات PDF.', 'warning');
      return;
    }
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (study && ['completed', 'cancelled'].includes(study.status)) {
      RIS.showToast('الحالة معتمدة أو ملغاة؛ لا يمكن تعديل المرفقات.', 'warning');
      return;
    }
    els.docImageFileInput?.click();
  }

  els.docPickImagesBtn?.addEventListener('click', triggerAttachmentPicker);
  els.editorAttachFilesBtn?.addEventListener('click', triggerAttachmentPicker);
  els.bottomAttachFilesBtn?.addEventListener('click', triggerAttachmentPicker);
  els.stripAddMoreFilesBtn?.addEventListener('click', triggerAttachmentPicker);
  els.stripOpenGalleryBtn?.addEventListener('click', () => {
    setSidePanelOpen(true);
    setActiveSideTab('images');
  });

  // Unified Case PDF button: opens approved PDF print view directly once finalized.
  els.docPrintUnifiedBtn?.addEventListener('click', openFinalPdfForCurrentStudy);

  // Smart WhatsApp delivery from the doctor screen: opens the selective send
  // modal (unified logic in common.js) for the currently selected study.
  els.docWhatsAppBtn?.addEventListener('click', () => {
    const study = state.studiesMap.get(String(state.selectedStudyId));
    if (!study) {
      RIS.showToast('اختر حالة أولاً قبل إرسال الواتساب للمريض', 'warning');
      return;
    }
    if (study.status === 'completed') {
      void RIS.openApprovedRecipientModal(study, { onRecorded: () => loadStudies(true) });
      return;
    }
    RIS.showToast('اعتمد الملف بعد المراجعة أولاً لإرساله للمريض.', 'warning');
  });

  els.docDropzone?.addEventListener('click', () => {
    if (state.selectedStudyId) els.docImageFileInput.click();
  });

  els.docImageFileInput?.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) {
      handleDocImageUpload(e.target.files);
    }
  });

  const dropTargets = [els.docDropzone, els.reportEditor].filter(Boolean);
  // Prevent the browser from navigating away and losing unsaved text when
  // a local file misses a target. Non-file drags retain normal editor behaviour.
  ['dragover', 'drop'].forEach(name => document.addEventListener(name, event => {
    if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
  }));
  ['dragenter', 'dragover'].forEach((evName) => {
    dropTargets.forEach(target => target.addEventListener(evName, (e) => {
      if (!e.dataTransfer?.files?.length && !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      target.classList.add('is-dragover');
    }));
  });

  ['dragleave', 'drop'].forEach((evName) => {
    dropTargets.forEach(target => target.addEventListener(evName, (e) => {
      if (!e.dataTransfer?.files?.length && !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      target.classList.remove('is-dragover');
    }));
  });

  dropTargets.forEach(target => target.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    e.preventDefault(); e.stopPropagation();
    const wordFiles = files.filter(file => /\.(docx|doc)$/i.test(file.name));
    if (wordFiles.length) {
      if (files.length !== 1) return RIS.showToast('اسحب ملف Word واحدًا فقط؛ ارفع الصور وPDF بشكل منفصل.', 'warning');
      void importDocxIntoEditor(wordFiles[0]);
    } else if (target === els.docDropzone) {
      void handleDocImageUpload(files);
    } else {
      RIS.showToast('اسحب ملف .docx هنا؛ الصور وPDF تُرفع في منطقة المرفقات.', 'warning');
    }
  }));

  // Ctrl+V clipboard images enter the SAME upload path as the dropzone and
  // file picker, so pasted screenshots land in the active study folder
  // (multi-file pastes upload together; text pastes are untouched).
  // Mirror the SERVER allowlist exactly (ext + MIME pairs, no BMP) so a
  // pasted batch can never bounce off the server's fileFilter — valid
  // files upload, unsupported ones are skipped with an Arabic notice.
  const PASTE_IMAGE_MIMES = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
  const PASTE_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  const PASTE_DOC_MIMES = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream']);
  const PASTE_DOC_EXTS = new Set(['.pdf']);
  // Clipboard images often arrive without a usable filename extension
  // (empty name, or a bare "blob") — the server's file filter requires a
  // valid extension, so give the File one inferred from its MIME type.
  // Types we cannot map are returned untouched and get skipped below.
  function withClipboardFileExtension(file, index) {
    const name = String((file && file.name) || '');
    if (/\.[A-Za-z0-9]{1,8}$/.test(name)) return file;
    const mime = String((file && file.type) || '').toLowerCase();
    const ext = PASTE_IMAGE_MIMES[mime] || (PASTE_DOC_MIMES.has(mime) ? '.pdf' : '');
    if (!ext) return file;
    try {
      const base = name && !/^blob$/i.test(name) ? name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) : 'pasted';
      return new File([file], `${base}-${Date.now()}-${index}${ext}`, { type: file.type, lastModified: file.lastModified || Date.now() });
    } catch {
      return file;
    }
  }
  function isPasteUploadable(file) {
    const name = String(file && file.name || '');
    const mime = String(file && file.type || '').toLowerCase();
    const extMatch = /\.[A-Za-z0-9]{1,8}$/.exec(name);
    // Prefer the filename extension; clipboard images often arrive unnamed.
    const ext = (extMatch ? extMatch[0] : (PASTE_IMAGE_MIMES[mime] || '')).toLowerCase();
    const imageMimeOk = !mime || Boolean(PASTE_IMAGE_MIMES[mime]); // no MIME → judge by extension only
    const docMimeOk = !mime || PASTE_DOC_MIMES.has(mime);
    if (PASTE_IMAGE_EXTS.has(ext)) return imageMimeOk;
    if (PASTE_DOC_EXTS.has(ext)) return docMimeOk;
    return false;
  }
  document.addEventListener('paste', (event) => {
    if (!state.selectedStudyId || !els.docDropzone) return;
    const files = Array.from(event.clipboardData?.files || []).map(withClipboardFileExtension);
    if (!files.length) return;
    const uploadable = files.filter(isPasteUploadable);
    const skipped = files.length - uploadable.length;
    if (!uploadable.length) {
      if (skipped) RIS.showToast('الملفات الملصقة غير مدعومة — المسموح: JPG، PNG، WEBP، GIF أو PDF.', 'warning');
      return;
    }
    event.preventDefault();
    if (skipped) RIS.showToast(`تم تجاهل ${skipped} ملف (BMP وغيره من الأنواع غير المدعومة) ورفع الباقي.`, 'warning', 3500);
    void handleDocImageUpload(uploadable);
  });

  async function deleteDoctorAttachment(studyId, filename) {
    const send = pin => RIS.apiFetch(`/api/studies/${studyId}/images/${encodeURIComponent(filename)}`, {
      method:'DELETE', body: pin ? {manager_pin:pin} : {}
    });
    try { return await send(); }
    catch (error) {
      if (error.status !== 403 || error.code !== 'MANAGER_PIN_REQUIRED') throw error;
      const pin = await RIS.promptManagerPin();
      if (!pin) return null;
      return send(pin);
    }
  }

  // ── Prior Studies Archive (Pro Add-on) listeners — doctor side ──
  els.docPriorProLockedBtn?.addEventListener('click', () => {
    RIS.openProFeatureModal('prior_studies_archive');
  });
  els.docPriorAttachmentsList?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-prior-att-open]');
    if (openBtn) openPriorAttachmentViewer(openBtn.getAttribute('data-prior-att-open'));
  });
  els.docPriorViewerClose?.addEventListener('click', closePriorViewer);
  els.docPriorViewerModal?.addEventListener('click', (e) => {
    if (e.target === els.docPriorViewerModal) closePriorViewer();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.docPriorViewerModal.classList.contains('hidden')) closePriorViewer();
  });
  els.docPriorViewerZoomIn?.addEventListener('click', () => {
    state.priorViewerState.zoom = Math.min(5, state.priorViewerState.zoom + 0.25);
    applyPriorViewerTransform();
  });
  els.docPriorViewerZoomOut?.addEventListener('click', () => {
    state.priorViewerState.zoom = Math.max(0.25, state.priorViewerState.zoom - 0.25);
    applyPriorViewerTransform();
  });
  els.docPriorViewerRotate?.addEventListener('click', () => {
    state.priorViewerState.rotation = (state.priorViewerState.rotation + 90) % 360;
    applyPriorViewerTransform();
  });

  els.docImagesGrid?.addEventListener('click', async (e) => {
    const openBtn = e.target.closest('button[data-doc-img-open]');
    if (openBtn) {
      const idx = Number(openBtn.dataset.docImgOpen) || 0;
      RIS.openImageLightbox(state.selectedStudyImages, idx);
      return;
    }
    const delBtn = e.target.closest('button[data-doc-img-del]');
    if (delBtn && state.selectedStudyId) {
      const filename = delBtn.dataset.docImgDel, studyId = state.selectedStudyId;
      const ok = await RIS.showConfirmModal({
        title: 'حذف صورة من الحالة',
        message: `هل تريد حذف الصورة الأصلية ومعاينتها "${filename}" من مجلد هذا المريض؟`,
        confirmLabel: 'حذف الصورة',
        dangerous: true
      });
      if (!ok) return;
      try {
        const res = await deleteDoctorAttachment(studyId, filename);
        if (!res) return;
        if (String(state.selectedStudyId) === String(studyId)) renderDocStudyImages(res.images || [], res.documents);
        RIS.showToast('تم حذف الصورة من المجلد', 'success');
        await loadStudies(true);
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
    }
  });

  // ─── Attached PDF documents: delete ─────────────────────────────────────

  els.docDocumentsList?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('button[data-doc-pdf-del]');
    if (!delBtn || !state.selectedStudyId) return;
    const filename = delBtn.dataset.docPdfDel, studyId = state.selectedStudyId;
    const doc = state.selectedStudyDocuments.find((d) => d.filename === filename);
    const ok = await RIS.showConfirmModal({
      title: 'حذف ملف PDF',
      message: `هل تريد حذف الملف "${doc ? (doc.display_name || doc.filename) : filename}" من مجلد هذه الحالة؟`,
      confirmLabel: 'حذف الملف',
      dangerous: true
    });
    if (!ok) return;
    try {
      const res = await deleteDoctorAttachment(studyId, filename);
      if (!res) return;
      if (String(state.selectedStudyId) === String(studyId)) renderDocStudyImages(res.images || [], res.documents || []);
      RIS.showToast('تم حذف ملف PDF من مجلد الحالة', 'success');
      await loadStudies(true);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Collapsible images / attachments panel ─────────────────────────────

  function setSidePanelOpen(open) {
    state.sidePanelOpen = Boolean(open);
    localStorage.setItem('ris_doc_side_panel', state.sidePanelOpen ? '1' : '0');
    els.docWorkspaceBody.classList.toggle('is-panel-open', state.sidePanelOpen);
    els.toggleSidePanelBtn.classList.toggle('is-active', state.sidePanelOpen);
    requestAnimationFrame(updatePaperScale);
  }
  setSidePanelOpen(state.sidePanelOpen);
  els.toggleSidePanelBtn?.addEventListener('click', () => setSidePanelOpen(!state.sidePanelOpen));
  els.docOpenPriorTabBtn?.addEventListener('click', () => setSidePanelOpen(true));

  // ─── Doctor signature: manual insert / remove ───────────────────────────

  els.insertSignatureBtn?.addEventListener('click', () => {
    if (!state.selectedStudyId) return;
    state.signatureInserted = !state.signatureInserted;
    renderPaperSignature();
    if (state.signatureInserted) {
      RIS.showToast('تم إدراج توقيع الطبيب والختم الرقمي أسفل التقرير مباشرة فوق التذييل', 'success', 2600);
      requestAnimationFrame(() => {
        els.paperSignatureSlot.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  });

  // ─── Templates modal: save as new · edit · delete ───────────────────────

  const TEMPLATE_MODALITIES = ['X-Ray', 'CT', 'MRI', 'US'];

  function editorHasContent() {
    return Boolean(els.reportEditor.textContent.trim());
  }

  function updateTplHint() {
    const len = els.reportEditor.textContent.trim().length;
    if (state.tplEditingId) {
      els.tplBodyHint.textContent = els.tplReplaceBodyChk.checked
        ? (len ? `سيتم استبدال محتوى القالب بنص التقرير الحالي (${len} حرف).` : 'المحرر فارغ — لا يمكن استبدال المحتوى بنص فارغ.')
        : 'سيتم تحديث اسم القالب ونوع الفحص فقط مع الإبقاء على محتواه.';
      els.tplSubmitBtn.disabled = els.tplReplaceBodyChk.checked && !len;
    } else {
      els.tplBodyHint.textContent = len
        ? `سيتم حفظ نص التقرير المكتوب حالياً (${len} حرف) كمحتوى للقالب الجديد.`
        : 'المحرر فارغ — اكتب التقرير أو عدّله أولاً ثم احفظه كقالب جديد.';
      els.tplSubmitBtn.disabled = !len;
    }
  }

  function resetTplForm() {
    state.tplEditingId = null;
    els.tplForm.reset();
    const study = state.selectedStudyId ? state.studiesMap.get(String(state.selectedStudyId)) : null;
    els.tplModalitySelect.value = study && TEMPLATE_MODALITIES.includes(study.modality) ? study.modality : 'CT';
    els.tplNameInput.value = study ? `${study.study_name || ''}`.trim() : '';
    if (els.tplExamInput) els.tplExamInput.value = study ? `${study.study_name || ''}`.trim() : '';
    els.tplSubmitBtn.textContent = 'حفظ كقالب جديد';
    els.tplCancelEditBtn.classList.add('hidden');
    els.tplReplaceBodyWrap.classList.add('hidden');
    updateTplHint();
    renderTemplatesList();
  }

  function startTplEdit(tpl) {
    state.tplEditingId = tpl.id;
    els.tplNameInput.value = tpl.title || '';
    if (els.tplExamInput) els.tplExamInput.value = tpl.exam_name || '';
    els.tplModalitySelect.value = TEMPLATE_MODALITIES.includes(tpl.modality) ? tpl.modality : 'CT';
    els.tplReplaceBodyChk.checked = false;
    els.tplReplaceBodyWrap.classList.remove('hidden');
    els.tplSubmitBtn.textContent = 'حفظ التعديلات';
    els.tplCancelEditBtn.classList.remove('hidden');
    updateTplHint();
    renderTemplatesList();
    els.tplNameInput.focus();
    els.tplNameInput.select();
  }

  function renderTemplatesList() {
    if (!els.tplList) return;
    const filterMod = els.tplListFilter.value;
    const q = els.tplListSearch.value.trim().toLowerCase();
    const rows = state.templates.filter((t) => {
      if (filterMod && t.modality !== filterMod) return false;
      if (q && !String(t.title || '').toLowerCase().includes(q)) return false;
      return true;
    });
    if (!rows.length) {
      els.tplList.innerHTML = '<div class="tpl-empty">لا توجد قوالب مطابقة.</div>';
      return;
    }
    els.tplList.innerHTML = rows.map((t) => {
      const snippet = String(t.template_body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
      const editing = String(state.tplEditingId) === String(t.id);
      return `
        <div class="tpl-row${editing ? ' is-editing' : ''}">
          <span class="tpl-mod">${RIS.escapeHtml(t.modality)}</span>
          <div class="tpl-row-body">
            <div class="tpl-row-title" dir="auto">${RIS.escapeHtml(t.title)}</div>
            ${snippet ? `<div class="tpl-row-snippet" dir="auto">${RIS.escapeHtml(snippet)}…</div>` : ''}
          </div>
          <div class="tpl-row-actions">
            <button type="button" data-tpl-insert="${t.id}" class="tpl-act is-insert">إدراج</button>
            <button type="button" data-tpl-edit="${t.id}" class="tpl-act">تعديل</button>
            <button type="button" data-tpl-del="${t.id}" class="tpl-act is-del">حذف</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function openTemplatesModal(mode) {
    resetTplForm();
    if (mode === 'new' && !editorHasContent()) {
      RIS.showToast('اكتب التقرير أولاً ثم احفظه كقالب جديد', 'warning', 2600);
    }
    els.tplModal.classList.remove('hidden');
    setTimeout(() => (mode === 'new' ? els.tplNameInput : els.tplListSearch).focus(), 30);
  }

  function closeTemplatesModal() {
    els.tplModal.classList.add('hidden');
    state.tplEditingId = null;
  }

  els.saveAsTemplateBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  els.saveAsTemplateBtn?.addEventListener('click', () => openTemplatesModal('new'));
  els.manageTemplatesBtn?.addEventListener('click', () => openTemplatesModal('manage'));
  els.tplModalCloseBtn?.addEventListener('click', closeTemplatesModal);
  els.tplModal?.addEventListener('click', (e) => { if (e.target === els.tplModal) closeTemplatesModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.tplModal.classList.contains('hidden') && !document.querySelector('.fixed.z-50')) closeTemplatesModal();
  });
  els.tplCancelEditBtn?.addEventListener('click', resetTplForm);
  els.tplReplaceBodyChk?.addEventListener('change', updateTplHint);
  els.tplListFilter?.addEventListener('change', renderTemplatesList);
  els.tplListSearch?.addEventListener('input', renderTemplatesList);

  els.seedDefaultTemplatesBtn?.addEventListener('click', async () => {
    els.seedDefaultTemplatesBtn.disabled = true;
    try {
      const res = await RIS.apiFetch('/api/templates/seed-defaults', { method: 'POST', body: {} });
      await loadTemplates();
      RIS.showToast(res.added ? `تم استيراد ${res.added} قوالب طبية قياسية بنجاح.` : 'جميع القوالب القياسية موجودة بالفعل.', 'success');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر استيراد القوالب القياسية.', 'error');
    } finally {
      els.seedDefaultTemplatesBtn.disabled = false;
    }
  });

  els.tplForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = els.tplNameInput.value.trim();
    const exam_name = els.tplExamInput ? els.tplExamInput.value.trim() : '';
    const modality = els.tplModalitySelect.value;
    if (!title) { els.tplNameInput.focus(); return; }
    if (!TEMPLATE_MODALITIES.includes(modality)) return;
    els.tplSubmitBtn.disabled = true;
    try {
      if (state.tplEditingId) {
        const body = { title, exam_name, modality };
        if (els.tplReplaceBodyChk.checked) {
          const html = getSerializedReportHtml();
          if (!html) throw new Error('المحرر فارغ — لا يمكن استبدال محتوى القالب.');
          body.template_body = html;
        }
        await RIS.apiFetch(`/api/templates/${state.tplEditingId}`, { method: 'PUT', body });
        RIS.showToast(`تم تحديث القالب: ${title}`, 'success');
      } else {
        const html = getSerializedReportHtml();
        if (!html) throw new Error('المحرر فارغ — اكتب التقرير أولاً.');
        await RIS.apiFetch('/api/templates', { method: 'POST', body: { title, exam_name, modality, template_body: html } });
        RIS.showToast(`تم حفظ القالب الجديد "${title}" (${modality}) ويظهر الآن في قائمة القوالب`, 'success', 3200);
      }
      await loadTemplates();
      resetTplForm();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      updateTplHint();
    }
  });

  els.tplList?.addEventListener('click', async (e) => {
    const insertBtn = e.target.closest('button[data-tpl-insert]');
    const editBtn = e.target.closest('button[data-tpl-edit]');
    const delBtn = e.target.closest('button[data-tpl-del]');
    const id = (insertBtn || editBtn || delBtn)?.dataset.tplInsert || (insertBtn || editBtn || delBtn)?.dataset.tplEdit || (insertBtn || editBtn || delBtn)?.dataset.tplDel;
    if (!id) return;
    const tpl = state.templatesMap.get(String(id));
    if (!tpl) return;
    if (insertBtn) {
      closeTemplatesModal();
      insertHtmlAtEditorCursor(RIS.sanitizeReportHtml(tpl.template_body || ''));
      RIS.showToast(`تم إدراج القالب: ${tpl.title}`, 'success', 2200);
      return;
    }
    if (editBtn) {
      startTplEdit(tpl);
      return;
    }
    const ok = await RIS.showConfirmModal({
      title: 'حذف قالب',
      message: `هل تريد حذف القالب "${tpl.title}" (${tpl.modality}) نهائياً؟ لن يتأثر أي تقرير محفوظ.`,
      confirmLabel: 'حذف القالب',
      dangerous: true
    });
    if (!ok) return;
    try {
      await RIS.apiFetch(`/api/templates/${tpl.id}`, { method: 'DELETE' });
      if (String(state.tplEditingId) === String(tpl.id)) state.tplEditingId = null;
      RIS.showToast('تم حذف القالب', 'success');
      await loadTemplates();
      if (!state.tplEditingId) resetTplForm();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Review Alert Banner & Real-Time SSE Sync ───────────────────────────

  function showReviewAlertBanner(data, mode = 'ready') {
    state.alertStudyId = data.study_id;
    const prefix = mode === 'sent'
      ? 'حالة جديدة مرسلة لك من الريسبشن:'
      : 'حالة جاهزة للمراجعة الفورية:';
    const assignedNote = data.assigned_doctor_name ? ` · إلى: ${data.assigned_doctor_name}` : '';
    els.reviewAlertTitle.textContent = `${prefix} ${data.full_name || 'مريض'}`;
    els.reviewAlertSubtitle.textContent = `${data.modality || ''} · ${data.study_name || ''} · رقم ${data.accession_number || ''} · ${data.image_count || 0} صور مرفوعة${assignedNote}`;
    els.reviewAlertBanner.classList.remove('hidden');
  }

  els.alertOpenStudyBtn?.addEventListener('click', async () => {
    if (!state.alertStudyId) return;
    await loadStudies(true);
    selectStudy(state.alertStudyId);
    els.reviewAlertBanner.classList.add('hidden');
  });

  els.alertDismissBtn?.addEventListener('click', () => {
    els.reviewAlertBanner.classList.add('hidden');
  });

  // ─── Notification Bell: unread list + sound toggle + desktop notifications ─
  function updateAlertBellBadge() {
    const count = state.unreadAlerts;
    if (els.alertBellBadge) {
      els.alertBellBadge.textContent = String(count);
      els.alertBellBadge.classList.toggle('hidden', count <= 0);
    }
  }

  function renderAlertBellPanel() {
    if (!els.alertBellPanel) return;
    els.alertBellPanel.innerHTML = `
      <div class="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
        <span class="text-xs font-bold text-slate-700">التنبيهات (${state.alerts.length})</span>
        <label class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
          <input type="checkbox" id="alertBellSoundChk" ${state.soundEnabled ? 'checked' : ''} class="accent-teal-700">
          صوت
        </label>
      </div>
      <div class="max-h-80 overflow-y-auto">
        ${state.alerts.length
          ? state.alerts.map((a) => `
            <button type="button" data-alert-open="${RIS.escapeHtml(a.study_id || '')}" class="w-full text-right px-3 py-2.5 border-b border-slate-50 hover:bg-teal-50/60 transition-colors ${a.read ? 'opacity-60' : ''}">
              <div class="text-xs font-bold text-slate-800">${RIS.escapeHtml(a.title)}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">${RIS.escapeHtml(a.body)}</div>
              <div class="text-[10px] text-slate-400 mt-1">${RIS.escapeHtml(RIS.formatDateTime(a.time))}</div>
            </button>
          `).join('')
          : `<div class="px-3 py-6 text-center text-xs text-slate-400">لا توجد تنبيهات سابقة.</div>`
        }
      </div>
    `;
  }

  function pushAlert(alert) {
    state.alerts.unshift({ ...alert, time: Date.now(), read: false });
    state.unreadAlerts = state.alerts.filter((a) => !a.read).length;
    updateAlertBellBadge();
    renderAlertBellPanel();
    if (state.soundEnabled) RIS.playNotificationChime();
    RIS.notifyBrowser(alert.title, alert.body);
    if (alert.toast) RIS.showToast(alert.toast, alert.type || 'info', alert.toastDuration || 5200);
  }

  els.alertBellBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    RIS.requestNotificationPermission();
    if (els.alertBellPanel.classList.contains('hidden')) {
      renderAlertBellPanel();
      els.alertBellPanel.classList.remove('hidden');
    } else {
      els.alertBellPanel.classList.add('hidden');
    }
  });

  document.addEventListener('click', (e) => {
    if (els.alertBellPanel && !els.alertBellPanel.classList.contains('hidden')
      && !els.alertBellPanel.contains(e.target) && !els.alertBellBtn.contains(e.target)) {
      els.alertBellPanel.classList.add('hidden');
    }
  });

  els.alertBellPanel?.addEventListener('change', (e) => {
    if (e.target.id === 'alertBellSoundChk') {
      state.soundEnabled = e.target.checked;
      localStorage.setItem('ris_doctor_sound', state.soundEnabled ? '1' : '0');
      syncSoundButton();
      renderAlertBellPanel();
      if (state.soundEnabled) RIS.playNotificationChime();
    }
  });

  els.alertBellPanel?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-alert-open]');
    if (!btn) return;
    const sid = btn.dataset.alertOpen;
    state.alerts.forEach((a) => { if (String(a.study_id) === String(sid)) a.read = true; });
    state.unreadAlerts = state.alerts.filter((a) => !a.read).length;
    updateAlertBellBadge();
    renderAlertBellPanel();
    els.alertBellPanel.classList.add('hidden');
    if (sid) { await loadStudies(true); selectStudy(sid); }
  });

  function initRealtimeSync() {
    RIS.subscribeRealtime({
      onStudyCreated: async (data) => {
        await loadStudies(true);
        if (data && data.study_id) {
          pushAlert({
            study_id: data.study_id,
            title: `حالة جديدة: ${data.full_name || 'مريض'}`,
            body: `${data.modality || ''} · ${data.study_name || ''} · رقم ${data.accession_number || ''}`,
            toast: `حالة جديدة من الريسبشن: ${data.full_name || 'مريض'} (${data.study_name || data.modality || ''})`,
            type: 'info'
          });
        }
      },
      onStudyUpdated: async (data) => {
        await loadStudies(true);
        if (data && String(data.study_id) === String(state.selectedStudyId) && data.source === 'word_listener') {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) {
            hydrateEditorFromSavedHtml(fresh.report_text || '');
            state.editorBaseline = getSerializedReportHtml();
            populateA4FromStudy(fresh);
            RIS.showToast('تمت مزامنة حفظ Word (Ctrl+S) تلقائياً مع السيرفر ✓', 'success', 2800);
          }
          return;
        }
        if (data && data.study_id && ['pending', 'in_progress'].includes(data.status)
          && String(data.study_id) !== String(state.selectedStudyId)) {
          pushAlert({
            study_id: data.study_id,
            title: `تحديث حالة: ${data.full_name || 'مريض'}`,
            body: `${data.modality || ''} · ${data.study_name || ''} · الحالة: ${data.status === 'pending' ? 'قيد الانتظار' : 'قيد الفحص'}`,
            toast: `تم تحويل حالة ${data.full_name || 'المريض'} إلى ${data.status === 'pending' ? 'قيد الانتظار' : 'قيد الفحص'}`,
            type: 'warning'
          });
        }
      },
      onApprovedPdfReady: async (data) => {
        await loadStudies(true);
        if (data && String(data.study_id) === String(state.selectedStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) populateA4FromStudy(fresh);
        }
      },
      onStudyDeleted: async (data) => {
        if (data && String(data.study_id) === String(state.selectedStudyId)) {
          state.selectedStudyId = null;
          state.selectedStudyImages = [];
          state.patientPriorStudies = [];
          els.selectedStudyHeader.classList.add('hidden');
          els.hdrTechNotesWrap.classList.add('hidden');
          els.docPriorHistoryAlertBar.classList.add('hidden');
          els.noStudySelectedState.classList.remove('hidden');
          setActiveSideTab('images');
          state.signatureInserted = false;
          renderPaperSignature();
          renderDocStudyDocuments([]);
          els.insertSignatureBtn.disabled = true;
          els.doctorSignatureInput.disabled = true;
          els.saveDraftBtn.disabled = true;
          els.approveReportBtn.disabled = true;
          if (els.directFinalizeReportBtn) els.directFinalizeReportBtn.disabled = true;
          if (els.bottomAttachFilesBtn) els.bottomAttachFilesBtn.disabled = true;
          els.hdrPrintPdfBtn?.classList.add('hidden');
          els.bottomPrintPdfBtn?.classList.add('hidden');
        }
        await loadStudies(true);
      },
      onImagesUpdated: async (data) => {
        await loadStudies(true);
        if (data && String(data.study_id) === String(state.selectedStudyId)) {
          await loadSelectedStudyImages(data.study_id, true);
        }
        if (data && data.action === 'upload' && data.full_name) {
          RIS.showToast(`تم رفع صور جديدة لحالة ${data.full_name} (${data.image_count} صورة)`, 'info', 3500);
        }
      },
      onSentToDoctor: async (data) => {
        await loadStudies(true);
        const myId = state.currentUser ? Number(state.currentUser.id) : null;
        const isForMe = !data.assigned_doctor_id
          || (myId && Number(data.assigned_doctor_id) === myId)
          || (state.currentUser && state.currentUser.role === 'admin');
        if (isForMe && data && data.study_id) {
          showReviewAlertBanner(data, 'sent');
          pushAlert({
            study_id: data.study_id,
            title: `حالة جديدة مرسلة لك: ${data.full_name || 'مريض'}`,
            body: `${data.modality || ''} · ${data.study_name || ''} · رقم ${data.accession_number || ''}`,
            toast: `حالة جديدة من الريسبشن: ${data.full_name || 'مريض'} (${data.study_name || ''}) في أعلى القائمة`,
            type: 'info'
          });
        }
      },
      onReadyForReview: async (data) => {
        await loadStudies(true);
        if (data && data.study_id) {
          showReviewAlertBanner(data, 'ready');
          pushAlert({
            study_id: data.study_id,
            title: `صور جاهزة للتقرير: ${data.full_name || 'مريض'}`,
            body: `${data.modality || ''} · ${data.study_name || ''} · ${data.image_count || 0} صور`,
            toast: `تنبيه مراجعة: صور ${data.full_name || 'المريض'} جاهزة للتقرير في أعلى القائمة`,
            type: 'warning'
          });
        }
      },
      onPacsImagesReady: async (data) => {
        if (window.RISFacilityMode && !window.RISFacilityMode.isPacsAllowed(null, data)) return;
        await loadStudies(true);
        if (data && data.study_id) {
          if (String(data.study_id) === String(state.selectedStudyId)) {
            const fresh = state.studiesMap.get(String(data.study_id));
            if (fresh) populateA4FromStudy(fresh);
          }
          showReviewAlertBanner(data, 'ready');
          pushAlert({
            study_id: data.study_id,
            title: `صور PACS جاهزة (Images Ready): ${data.full_name || 'مريض'}`,
            body: `${data.modality || ''} · ${data.study_name || ''} · رقم ${data.accession_number || ''}`,
            toast: `وصلت صور PACS لفحص ${data.full_name || 'المريض'} (${data.study_name || ''}) — اضغط View Images للمراجعة`,
            type: 'info'
          });
        }
      },
      onReportCompleted: async (data) => {
        await loadStudies(true);
        if (data && String(data.study_id) === String(state.selectedStudyId)) {
          const fresh = state.studiesMap.get(String(data.study_id));
          if (fresh) {
            hydrateEditorFromSavedHtml(fresh.report_text || '');
            state.editorBaseline = getSerializedReportHtml();
            state.signatureInserted = true;
            populateA4FromStudy(fresh);
            renderPaperSignature();
            if (data.source === 'word_listener') {
              RIS.showToast('تم اعتماد التقرير من Word وتجهيز ملف PDF النهائي للطباعة ✓', 'success', 4500);
            }
          }
        }
      },
      onSettingsUpdated: async (freshSettings) => {
        applyDoctorStationery(freshSettings);
        await initProviderPrivacyAndMacrosUI();
        syncDoctorModeUI();
        renderWorklist();
      }
    });
  }

  async function initProviderPrivacyAndMacrosUI() {
    const user = state.currentUser;
    if (!user) return;
    const toggles = RIS.facilityMode?.getEffectiveFeatureToggles?.() || {};
    const macrosEnabled = toggles.enable_smart_macros !== false;
    document.getElementById('clinicSmartMacrosBar')?.classList.toggle('hidden', !macrosEnabled);
    document.getElementById('physioSmartMacrosBar')?.classList.toggle('hidden', !macrosEnabled);

    const privacyBanner = document.getElementById('docProviderPrivacyBanner');
    const adminFilterWrap = document.getElementById('docAdminProviderFilterWrap');
    const adminSelect = document.getElementById('docAdminProviderFilter');
    if (user.role === 'doctor') {
      if (privacyBanner) {
        privacyBanner.textContent = `🔒 قائمة حالاتك الخاصة: ${user.full_name || user.username}`;
        privacyBanner.classList.remove('hidden');
      }
      adminFilterWrap?.classList.add('hidden');
    } else if (user.role === 'admin') {
      privacyBanner?.classList.add('hidden');
      adminFilterWrap?.classList.remove('hidden');
      try {
        const docs = await RIS.apiFetch('/api/doctors');
        if (adminSelect && Array.isArray(docs)) {
          adminSelect.innerHTML = '<option value="">كل الأطباء والأخصائيين المنفذين</option>' +
            docs.map((d) => `<option value="${d.id}">${RIS.escapeHtml(d.full_name)}</option>`).join('');
        }
      } catch (_) { /* ignore */ }
    }
  }

  document.getElementById('docAdminProviderFilter')?.addEventListener('change', () => loadStudies(true));

  document.getElementById('applyClinicMacroBtn')?.addEventListener('click', () => {
    const id = document.getElementById('clinicMacroSelect')?.value;
    const tpl = id ? state.templatesMap.get(String(id)) : null;
    if (!tpl) {
      RIS.showToast('اختر روشتة جاهزة من القائمة أولاً', 'warning');
      return;
    }
    const st = tpl.structured || {};
    if (st.diagnosis && structuredEls.clinicDiagnosis) structuredEls.clinicDiagnosis.value = st.diagnosis;
    if (st.clinical_notes && structuredEls.clinicNotes) structuredEls.clinicNotes.value = st.clinical_notes;
    if (st.follow_up && structuredEls.clinicFollowUp) structuredEls.clinicFollowUp.value = st.follow_up;
    if (Array.isArray(st.medications) && structuredEls.clinicMedsTbody) {
      structuredEls.clinicMedsTbody.innerHTML = '';
      st.medications.forEach((m) => appendClinicMedRow({
        drug_name: m.drug_name || m.drug || '',
        frequency: m.frequency || m.dose || '',
        duration: m.duration || ''
      }));
    }
    syncStructuredPanelToEditor('clinic');
    RIS.showToast(`تم تطبيق الروشتة الجاهزة: ${tpl.title}`, 'success');
  });

  document.getElementById('saveClinicMacroBtn')?.addEventListener('click', async () => {
    const data = collectClinicClinicalData();
    const defaultTitle = data.diagnosis ? `روشتة: ${data.diagnosis}` : 'قالب روشتة طبية سريعة';
    const title = window.prompt('اسم قالب الروشتة الجاهزة (Macro):', defaultTitle);
    if (!title || !title.trim()) return;
    const html = RIS.facilityMode ? RIS.facilityMode.buildClinicPrescriptionHtml(data) : '<p>Rx</p>';
    try {
      await RIS.apiFetch('/api/templates', {
        method: 'POST',
        body: {
          modality: 'CLINIC',
          title: title.trim(),
          exam_name: data.diagnosis || '',
          template_scope: 'personal',
          template_body: html,
          structured_json: {
            diagnosis: data.diagnosis,
            clinical_notes: data.clinical_notes || data.notes || '',
            follow_up: data.follow_up || '',
            medications: data.medications || []
          }
        }
      });
      RIS.showToast('تم حفظ الروشتة كقالب جاهز سريع', 'success');
      await loadTemplates();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ قالب الروشتة', 'error');
    }
  });

  document.getElementById('applyPhysioMacroBtn')?.addEventListener('click', () => {
    const id = document.getElementById('physioMacroSelect')?.value;
    const tpl = id ? state.templatesMap.get(String(id)) : null;
    if (!tpl) {
      RIS.showToast('اختر بروتوكول تأهيل من القائمة أولاً', 'warning');
      return;
    }
    const st = tpl.structured || {};
    if ((st.physio_diagnosis || st.diagnosis) && structuredEls.physioDiagnosis) {
      structuredEls.physioDiagnosis.value = st.physio_diagnosis || st.diagnosis;
    }
    if ((st.modalities_used || st.devices_used) && structuredEls.physioDevices) {
      structuredEls.physioDevices.value = st.modalities_used || st.devices_used;
    }
    if ((st.home_program || st.exercises) && structuredEls.physioExercises) {
      structuredEls.physioExercises.value = st.home_program || st.exercises;
    }
    if ((st.progress_note || st.treatment_goals || st.progress_plan) && structuredEls.physioPlan) {
      structuredEls.physioPlan.value = st.progress_note || st.treatment_goals || st.progress_plan;
    }
    syncStructuredPanelToEditor('physio');
    RIS.showToast(`تم تطبيق بروتوكول التأهيل: ${tpl.title}`, 'success');
  });

  document.getElementById('savePhysioMacroBtn')?.addEventListener('click', async () => {
    const data = collectPhysioClinicalData();
    const defaultTitle = data.physio_diagnosis ? `بروتوكول: ${data.physio_diagnosis}` : 'خطة تأهيل جاهزة';
    const title = window.prompt('اسم بروتوكول / خطة التأهيل الجاهزة (Macro):', defaultTitle);
    if (!title || !title.trim()) return;
    const html = RIS.facilityMode ? RIS.facilityMode.buildPhysioReportHtml(data) : '<p>Physio Plan</p>';
    try {
      await RIS.apiFetch('/api/templates', {
        method: 'POST',
        body: {
          modality: 'PHYSIO',
          title: title.trim(),
          exam_name: data.physio_diagnosis || '',
          template_scope: 'personal',
          template_body: html,
          structured_json: {
            physio_diagnosis: data.physio_diagnosis || '',
            modalities_used: data.devices_used || '',
            home_program: data.exercises || '',
            progress_note: data.progress_plan || ''
          }
        }
      });
      RIS.showToast('تم حفظ خطة التأهيل كقالب جاهز سريع', 'success');
      await loadTemplates();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ خطة التأهيل', 'error');
    }
  });

  async function bootDoctorPage() {
    const user = await RIS.initAuthGuard({ allowedRoles: ['doctor', 'admin'] });
    if (!user) return;
    state.currentUser = user;
    await RIS.loadCenterSettings().catch(() => {});
    await initProviderPrivacyAndMacrosUI();
    syncDoctorModeUI();
    window.addEventListener('ris:settings-updated', () => {
      initProviderPrivacyAndMacrosUI();
      syncDoctorModeUI();
    });

    // Pre-fill doctor signature with signed-in doctor's name if not customized yet
    if (els.doctorSignatureInput) {
      els.doctorSignatureInput.value = savedSignatureName() || user.full_name || user.username || '';
    }
    renderPaperSignature();

    setInterval(() => {
      if (!document.hidden) loadStudies(true);
    }, 15000);
    loadStudies();
    loadTemplates();
    initRealtimeSync();
  }

  bootDoctorPage();
})();

(function initDoctorEditorModule(global) {
  'use strict';

  const BUILTIN_SMART_MACROS = Object.freeze({
    '.norm': 'No significant abnormality detected. Conclusion: Normal study.',
    '.cxr': 'Both lung fields are clear. Normal cardiothoracic ratio. No pleural effusion. Conclusion: Normal chest X-ray.',
    '.usabd': 'Liver, gallbladder, spleen, pancreas and both kidneys appear normal in size and echotexture. Conclusion: Normal abdominal ultrasound.',
    '.labok': 'All tested parameters are within normal reference intervals.',
    '.rxok': 'الالتزام بالجرعة الموصوفة والمتابعة خلال أسبوعين.'
  });

  function createDoctorEditorController({
    els,
    structuredEls,
    state,
    currentSignatureName,
    collectActiveClinicalData,
    hydrateEditorFromSavedHtml,
    populateA4FromStudy,
    hydrateStructuredPanelsFromStudy,
    renderPaperSignature,
    ensureSinglePageFitBeforeFinalize,
    launchZeroDownloadWord,
    focusSystemReportEditor,
    loadStudies
  }) {
    const RIS = global.RIS;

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

    function bindEvents() {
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

      const workflow = global.RISDoctorWorkflow.create({
        current: () => state.studiesMap.get(String(state.selectedStudyId)),
        html: getSerializedReportHtml,
        clinicalData: collectActiveClinicalData,
        baseline: () => state.editorBaseline,
        signature: currentSignatureName,
        ensureSinglePageFit: ensureSinglePageFitBeforeFinalize,
        openDirectWord: (opts) => launchZeroDownloadWord(opts),
        onSystemEditor: (opts) => focusSystemReportEditor(opts),
        getTemplates: () => state.templates,
        onApproved: async (updated) => {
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
          if (res) {
            RIS.showToast(
              res.duplicate ? 'التقرير موجود مسبقاً في صندوق واتساب.' : 'تمت إضافة ملف PDF النهائي لصندوق واتساب المؤجل.',
              'success'
            );
          }
        } catch (err) {
          RIS.showToast(err.message || 'تعذر الإضافة لصندوق واتساب.', 'error');
        }
      });

      return workflow;
    }

    return {
      BUILTIN_SMART_MACROS,
      getSerializedReportHtml,
      syncApprovedPdfButton,
      persistReport,
      resolveSmartMacroExpansion,
      bindEvents
    };
  }

  global.DoctorEditor = {
    createDoctorEditorController,
    BUILTIN_SMART_MACROS
  };
})(window);

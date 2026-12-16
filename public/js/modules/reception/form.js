(function initReceptionFormModule(global) {
  'use strict';

  function createReceptionFormController({
    els,
    state,
    loadReferringDoctorSuggestions,
    syncReferringDoctorPhone,
    setSelectedModality,
    setSelectedPaymentMethod,
    updateFinancialDisplay,
    openCaseByPatientId
  }) {
    const RIS = global.RIS;
    let transliterateDebounce = null;

    function hideDuplicateAlert() {
      state.duplicateMatches = [];
      els.duplicatePatientAlert?.classList.add('hidden');
      if (els.duplicatePatientList) els.duplicatePatientList.innerHTML = '';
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
      if (typeof loadReferringDoctorSuggestions === 'function') {
        loadReferringDoctorSuggestions().then(syncReferringDoctorPhone);
      }

      els.fullName.readOnly = true;
      els.selectedPatientBannerName.textContent = patient.full_name;
      els.selectedPatientBannerCode.textContent = `ID ${patient.patient_code}`;
      els.selectedPatientBanner.classList.remove('hidden');
      hideDuplicateAlert();
      els.caseIdLookupResults?.classList.add('hidden');
      els.studyName?.focus();
      RIS.showToast(`تم ربط النموذج بملف ${patient.full_name} (رقم الملف ${patient.patient_code})`, 'info');
    }

    function clearSelectedPatient() {
      els.selectedPatientId.value = '';
      els.fullName.readOnly = false;
      els.selectedPatientBanner?.classList.add('hidden');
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
        } catch (_) {
          // Non-fatal background check
        }
      }, 230);
    }

    function scheduleEnglishNamePreview() {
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
        } catch (_) {
          // Non-fatal preview
        }
      }, 250);
    }

    function bindEvents() {
      document.getElementById('debtor_type')?.addEventListener('change', syncRegistrationDebtorUI);
      els.clearSelectedPatientBtn?.addEventListener('click', resetFormCompletely);
      els.resetFormBtn?.addEventListener('click', resetFormCompletely);
      els.dismissDuplicateAlertBtn?.addEventListener('click', hideDuplicateAlert);
      els.fullName?.addEventListener('input', scheduleDuplicateCheck);
      els.phone?.addEventListener('input', scheduleDuplicateCheck);
      els.patientEnglishName?.addEventListener('input', () => {
        if (els.patientEnglishName) {
          els.patientEnglishName.dataset.manual = els.patientEnglishName.value.trim() ? '1' : '0';
        }
      });
      els.fullName?.addEventListener('input', scheduleEnglishNamePreview);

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
            if (typeof openCaseByPatientId === 'function') {
              await openCaseByPatientId(pat.id);
            }
          }
        }
      });
    }

    return {
      hideDuplicateAlert,
      selectExistingPatient,
      clearSelectedPatient,
      syncRegistrationDebtorUI,
      resetFormCompletely,
      renderDuplicateMatches,
      scheduleDuplicateCheck,
      bindEvents
    };
  }

  global.ReceptionForm = {
    createReceptionFormController
  };
})(window);

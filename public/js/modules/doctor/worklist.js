(function initDoctorWorklistModule(global) {
  'use strict';

  function createDoctorWorklistController({ els, state, selectStudy, openReportPreview, loadStudies }) {
    const RIS = global.RIS;

    function renderWorklist() {
      const q = String(state.docSearch || '').toLowerCase();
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
        if (state.docModalityFilter) {
          if (state.docModalityFilter === 'Doppler') {
            const isDoppler = s.modality === 'Doppler' || /(doppler|دوبلر)/i.test(String(s.study_name || ''));
            if (!isDoppler) return false;
          } else if (s.modality !== state.docModalityFilter) {
            return false;
          }
        }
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
      if (els.worklistCount) {
        els.worklistCount.textContent = delayedCount > 0
          ? `${filtered.length} حالة · ⏱ ${delayedCount} متأخرة`
          : `${filtered.length} حالة`;
      }

      if (!els.worklistContainer) return;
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
        const pacsAllowedForRow = !global.RISFacilityMode || global.RISFacilityMode.isPacsAllowed(null, s);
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

        const vCount = Number(s.visit_study_count) || 1;
        let visitChipsHtml = '';
        if (vCount >= 2) {
          const vIds = String(s.visit_study_ids || '').split(',').filter(Boolean);
          const vNames = String(s.visit_study_names || '').split(' · ');
          visitChipsHtml = `<div class="visit-chip-row" title="عناصر الزيارة الموحدة">${vNames.map((nm, i) => {
            const own = String(vIds[i] || '') === String(s.id);
            return `<span class="visit-chip ${own ? 'is-own' : ''}">${i + 1}. ${RIS.escapeHtml(nm)}</span>`;
          }).join('')}</div>`;
        }

        return `
          <div
            role="button"
            tabindex="0"
            data-study-id="${s.id}"
            class="worklist-item worklist-row w-full text-right px-4 py-3 transition-colors cursor-pointer ${rowBg}"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div class="flex flex-wrap items-center gap-2 min-w-0">
                <span class="font-bold text-sm text-white truncate">${RIS.escapeHtml(s.full_name)}</span>
                <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/40 text-teal-300 shrink-0">${RIS.escapeHtml(s.modality)}</span>
                <span class="text-xs text-slate-300 truncate">${RIS.escapeHtml(s.study_name)}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                ${typeof RIS.renderWaitTimeBadge === 'function' ? RIS.renderWaitTimeBadge(s, { dark: true }) : ''}
                ${showDayChip ? `<span class="text-[10px] font-mono text-slate-400 bg-slate-900/80 border border-slate-700/70 px-1.5 py-0.5 rounded shrink-0" dir="ltr">${RIS.escapeHtml(studyDay)}</span>` : ''}
                <span class="text-xs font-bold ${statusColor} shrink-0">${RIS.escapeHtml(statusLabel)}</span>
                <button
                  type="button"
                  data-preview-study="${s.id}"
                  class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-teal-700 border border-slate-600/80 hover:border-teal-500 text-slate-100 text-[11px] font-bold transition-colors whitespace-nowrap"
                  title="معاينة ورقة التقرير"
                >
                  📄 معاينة التقرير
                </button>
              </div>
            </div>
            ${visitChipsHtml}
            <div class="flex flex-wrap items-center justify-between gap-2 mt-1 text-[11px]">
              <span class="font-mono text-slate-400 truncate"><span class="text-teal-300 font-extrabold">ID ${RIS.escapeHtml(s.patient_code)}</span> · ${RIS.escapeHtml(s.accession_number)} · <span class="${imgCount > 0 ? 'text-cyan-300 font-semibold' : 'text-slate-500'}">${imgCount} ${pacsAllowedForRow ? 'صور' : 'مرفق'}</span>${isPacsReady ? ' · <span class="text-emerald-300 font-extrabold">PACS ✓</span>' : (pacsAllowedForRow && (s.pacs_status === 'mwl_pushed' || s.worklist_sync_status === 'synced') ? ' · <span class="text-sky-300 font-bold">WL Sent</span>' : '')}${totalExams > 1 ? ` · <span class="text-teal-300 font-semibold">${totalExams} ${RIS.escapeHtml(vocab.servicePlural)}</span>` : ''}</span>
            </div>
          </div>
        `;
      }).join('');
    }

    function syncModalityButtonStyles() {
      document.querySelectorAll('#docModFilterGroup .doc-mod-btn').forEach((b) => {
        const active = (b.dataset.docMod || '') === (state.docModalityFilter || '');
        b.classList.toggle('bg-teal-600', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('font-bold', active);
        b.classList.toggle('text-slate-400', !active);
        b.classList.toggle('hover:text-white', !active);
        b.classList.toggle('font-medium', !active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    function bindEvents() {
      els.worklistContainer?.addEventListener('click', (e) => {
        const previewBtn = e.target.closest('button[data-preview-study]');
        if (previewBtn) {
          e.stopPropagation();
          const targetId = previewBtn.dataset.previewStudy;
          selectStudy(targetId);
          if (typeof openReportPreview === 'function') openReportPreview();
          return;
        }
        const item = e.target.closest('[data-study-id]');
        if (!item) return;
        selectStudy(item.dataset.studyId);
      });

      els.worklistContainer?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = e.target.closest('[data-study-id]');
        if (!item || e.target.closest('button')) return;
        e.preventDefault();
        selectStudy(item.dataset.studyId);
      });

      if (global.RISDoctorWorkflow && typeof global.RISDoctorWorkflow.bindDateFilterToolbar === 'function') {
        global.RISDoctorWorkflow.bindDateFilterToolbar({
          root: document,
          initialFilter: state.docDateFilter,
          onChange: ({ dateFilter, customDate }) => {
            state.docDateFilter = dateFilter;
            state.docCustomDate = customDate;
            loadStudies(true);
          }
        });
      }

      document.querySelectorAll('#docModFilterGroup .doc-mod-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.docModalityFilter = btn.dataset.docMod || '';
          syncModalityButtonStyles();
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
    }

    return {
      renderWorklist,
      bindEvents
    };
  }

  global.DoctorWorklist = {
    createDoctorWorklistController
  };
})(window);

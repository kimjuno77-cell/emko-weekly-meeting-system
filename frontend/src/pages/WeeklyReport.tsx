// 설명: 주간회의 리포트 페이지 컴포넌트 (회의 중 실시간 수정·완료 처리, 완료 보관함, PDF 및 Excel 다운로드 포함)

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import {
  getWeeklyUpdatesByWeek,
  getPrevWeekDates,
  createWeeklyUpdate,
} from '@/services/weeklyUpdateService';
import { getAllTeams } from '@/services/teamService';
import { updateTask, deleteTask } from '@/services/taskService';
import {
  completePendingItem,
  deletePendingItem,
  reopenPendingItem,
} from '@/services/pendingService';
import {
  Team,
  WeeklyUpdate,
  PendingItem,
  ProjectMobilization,
  Task,
  TaskType,
  UserProfile,
} from '@/types';
import { startOfWeek, endOfWeek, format, addWeeks, subWeeks } from 'date-fns';
import toast from 'react-hot-toast';
import {
  Printer,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Calendar,
  Download,
  FileSpreadsheet,
  ArrowRightLeft,
  Edit2,
  Trash2,
  Check,
  Plus,
  RotateCcw,
  Archive,
  Pencil,
} from 'lucide-react';

// Third-party packages for export
import html2pdf from 'html2pdf.js';
import * as XLSX from 'xlsx';

// 설명: 리치 텍스트 서식 및 캡처 이미지를 렌더링하는 뷰어 컴포넌트 임포트
import { RichTextViewer } from '@/components/RichTextEditor';
import { ReportTaskModal, ReportPendingModal } from '@/components/ReportQuickEditModal';

const WeeklyReport = () => {
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const [weeklyUpdates, setWeeklyUpdates] = useState<WeeklyUpdate[]>([]);
  const [prevWeeklyUpdates, setPrevWeeklyUpdates] = useState<WeeklyUpdate[]>([]);
  const [showComparisonMode, setShowComparisonMode] = useState(false);
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<UserProfile[]>([]);
  const [highPriorityPending, setHighPriorityPending] = useState<PendingItem[]>([]);
  const [completedPendingList, setCompletedPendingList] = useState<PendingItem[]>([]);

  // 설명: 회의 진행 중 보고서 화면에서 바로 수정/완료 처리를 할 수 있는 편집 모드 상태
  const [isEditMode, setIsEditMode] = useState(false);

  // 설명: 완료된 이슈 및 완료된 Pending 보관함 펼침 상태
  const [showCompletedIssues, setShowCompletedIssues] = useState(false);
  const [showCompletedPending, setShowCompletedPending] = useState(false);

  // 설명: 보고서 내 업무(Task) 빠른 등록/수정 모달 상태
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskModalUpdateId, setTaskModalUpdateId] = useState<string | null>(null);
  const [taskModalTeamId, setTaskModalTeamId] = useState<string | null>(null);
  const [taskModalTeamName, setTaskModalTeamName] = useState('');
  const [taskModalDefaultType, setTaskModalDefaultType] = useState<TaskType>('progress');
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  // 설명: 보고서 내 Pending 항목 빠른 등록/수정 모달 상태
  const [pendingModalOpen, setPendingModalOpen] = useState(false);
  const [editingPending, setEditingPending] = useState<PendingItem | null>(null);

  // M-Plan Data for Excel Export
  const [mobilizations, setMobilizations] = useState<ProjectMobilization[]>([]);

  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const reportRef = useRef<HTMLDivElement>(null);

  const weekStart = startOfWeek(currentDate, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(currentDate, { weekStartsOn: 1 });
  const weekStartDateStr = format(weekStart, 'yyyy-MM-dd');

  // 설명: 내보내기(PDF) 중에는 편집 버튼을 숨겨 깔끔한 인쇄용 보고서 문서를 유지합니다
  const showEditControls = isEditMode && !isExporting;

  useEffect(() => {
    fetchReportData(false);
  }, [currentDate]);

  // 설명: 보고서 데이터를 불러옵니다 (silent가 true이면 로딩 스피너 없이 부드럽게 최신화합니다)
  const fetchReportData = async (silent: boolean = false) => {
    try {
      if (!silent) {
        setLoading(true);
      }

      const updates = await getWeeklyUpdatesByWeek(weekStartDateStr);
      setWeeklyUpdates(updates.filter((u) => u.status !== 'draft'));

      const prevWeekStartStr = getPrevWeekDates(weekStartDateStr).weekStartDate;
      const prevUpdates = await getWeeklyUpdatesByWeek(prevWeekStartStr);
      setPrevWeeklyUpdates(prevUpdates.filter((u) => u.status !== 'draft'));

      const teamsList = await getAllTeams();
      // 기술총괄팀 최상단 고정 정렬
      const sortedTeams = [...teamsList].sort((a, b) => {
        if (a.name === '기술총괄팀') return -1;
        if (b.name === '기술총괄팀') return 1;
        return 0;
      });
      setTeams(sortedTeams);

      // 설명: 담당자 지정 드롭다운에 사용할 활성 사용자 목록을 함께 조회합니다
      const { data: memberData } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('is_active', true)
        .order('full_name', { ascending: true });

      if (memberData) setMembers(memberData);

      // 설명: 미완료 Pending 항목 조회
      const { data: pendingData } = await supabase
        .from('pending_items')
        .select('*, team:teams(*), assignee:user_profiles!assigned_to(*)')
        .eq('is_completed', false)
        .order('priority', { ascending: true })
        .order('target_date', { ascending: true });

      if (pendingData) setHighPriorityPending(pendingData);

      // 설명: 완료 항목 보관함 확인 및 복구를 위해 최근 완료된 Pending 항목(최대 30건)을 조회합니다
      const { data: completedData } = await supabase
        .from('pending_items')
        .select('*, team:teams(*), assignee:user_profiles!assigned_to(*)')
        .eq('is_completed', true)
        .order('completed_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(30);

      if (completedData) setCompletedPendingList(completedData);

      // Fetch M-Plan data for Excel Export
      const { data: mobData } = await supabase
        .from('project_mobilizations')
        .select('*, project:projects(name), user:user_profiles!project_mobilizations_user_id_fkey(full_name), phase:project_phases(phase_name)');

      if (mobData) setMobilizations(mobData as ProjectMobilization[]);
    } catch (error) {
      console.error('리포트 조회 실패:', error);
      toast.error('리포트 데이터를 불러오는데 실패했습니다.');
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };

  const handlePrevWeek = () => setCurrentDate((prev) => subWeeks(prev, 1));
  const handleNextWeek = () => setCurrentDate((prev) => addWeeks(prev, 1));
  const handleCurrentWeek = () => setCurrentDate(new Date());

  // 설명: 업무 추가 모달 열기
  const openAddTaskModal = (
    updateId: string,
    teamId: string | null,
    teamName: string,
    taskType: TaskType
  ) => {
    setEditingTask(null);
    setTaskModalUpdateId(updateId);
    setTaskModalTeamId(teamId);
    setTaskModalTeamName(teamName);
    setTaskModalDefaultType(taskType);
    setTaskModalOpen(true);
  };

  // 설명: 업무 수정 모달 열기
  const openEditTaskModal = (task: Task, teamId: string | null, teamName: string) => {
    setEditingTask(task);
    setTaskModalUpdateId(task.weekly_update_id);
    setTaskModalTeamId(teamId);
    setTaskModalTeamName(teamName);
    setTaskModalDefaultType(task.task_type);
    setTaskModalOpen(true);
  };

  // 설명: 미제출 팀 카드에서 회의 중 즉시 업무 보고를 시작할 수 있도록 보고서 레코드 생성 후 모달을 엽니다
  const handleStartTeamReportAndAddTask = async (team: Team) => {
    try {
      const createdUpdate = await createWeeklyUpdate({
        team_id: team.id,
        project_id: null,
        week_start_date: weekStartDateStr,
        week_end_date: format(weekEnd, 'yyyy-MM-dd'),
        status: 'submitted',
        notes: '',
      });
      await fetchReportData(true);
      openAddTaskModal(createdUpdate.id, team.id, team.name, 'progress');
    } catch (error: any) {
      console.error('팀 주간 보고 시작 실패:', error);
      toast.error(error?.message || '보고서를 생성하는데 실패했습니다.');
    }
  };

  // 설명: 주요 이슈 또는 일반 업무를 완료 처리합니다 (연동된 Pending 항목도 자동 완료 처리)
  const handleCompleteTask = async (task: Task) => {
    try {
      await updateTask(task.id, {
        status: 'completed',
        progress_percentage: 100,
      });
      toast.success(
        task.task_type === 'issue'
          ? '이슈가 완료 처리되어 완료 항목 보관함으로 이동했습니다.'
          : '작업이 완료 처리되었습니다.'
      );
      await fetchReportData(true);
    } catch (error: any) {
      console.error('업무 완료 처리 실패:', error);
      toast.error(error?.message || '완료 처리에 실패했습니다.');
    }
  };

  // 설명: 완료 처리된 이슈를 다시 진행 중 상태로 복구합니다 (연동된 Pending도 함께 복구)
  const handleReopenTask = async (task: Task) => {
    try {
      await updateTask(task.id, {
        status: 'in_progress',
        progress_percentage: 50,
      });
      toast.success('이슈가 미완료 상태로 복구되었습니다.');
      await fetchReportData(true);
    } catch (error: any) {
      console.error('이슈 복구 실패:', error);
      toast.error(error?.message || '상태 복구에 실패했습니다.');
    }
  };

  // 설명: 업무 항목 삭제 처리
  const handleDeleteTaskItem = async (task: Task) => {
    if (!window.confirm(`'${task.title}' 항목을 삭제하시겠습니까?`)) return;
    try {
      await deleteTask(task.id);
      toast.success('항목이 삭제되었습니다.');
      await fetchReportData(true);
    } catch (error: any) {
      console.error('업무 삭제 실패:', error);
      toast.error(error?.message || '삭제에 실패했습니다.');
    }
  };

  // 설명: Pending 항목 추가/수정 모달 열기
  const openAddPendingModal = () => {
    setEditingPending(null);
    setPendingModalOpen(true);
  };

  const openEditPendingModal = (item: PendingItem) => {
    setEditingPending(item);
    setPendingModalOpen(true);
  };

  // 설명: Pending 항목 원클릭 완료 처리 (미완료 목록에서 제거되고 완료 보관함에 저장됨)
  const handleCompletePending = async (item: PendingItem) => {
    try {
      await completePendingItem(item.id);
      toast.success('Pending 항목이 완료 처리되어 완료 항목 보관함에 저장되었습니다.');
      await fetchReportData(true);
    } catch (error: any) {
      console.error('Pending 완료 실패:', error);
      toast.error(error?.message || '완료 처리에 실패했습니다.');
    }
  };

  // 설명: 완료된 Pending 항목을 다시 진행 중으로 복구
  const handleReopenPending = async (item: PendingItem) => {
    try {
      await reopenPendingItem(item.id);
      toast.success('Pending 항목이 진행 중 목록으로 복구되었습니다.');
      await fetchReportData(true);
    } catch (error: any) {
      console.error('Pending 복구 실패:', error);
      toast.error(error?.message || '복구 처리에 실패했습니다.');
    }
  };

  // 설명: Pending 항목 영구 삭제
  const handleDeletePending = async (item: PendingItem) => {
    if (!window.confirm(`'${item.title}' Pending 항목을 영구 삭제하시겠습니까?`)) return;
    try {
      await deletePendingItem(item.id);
      toast.success('Pending 항목이 삭제되었습니다.');
      await fetchReportData(true);
    } catch (error: any) {
      console.error('Pending 삭제 실패:', error);
      toast.error(error?.message || '삭제에 실패했습니다.');
    }
  };

  // PDF Export
  const downloadPDF = () => {
    if (!reportRef.current) return;
    setIsExporting(true);

    // 설명: 편집 컨트롤이 DOM에서 완전히 숨겨진 뒤 PDF 캡처를 실행합니다
    setTimeout(() => {
      if (!reportRef.current) {
        setIsExporting(false);
        return;
      }

      const element = reportRef.current;
      const opt = {
        margin: 10,
        filename: `Weekly_Report_${format(weekStart, 'yyyyMMdd')}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      };

      html2pdf()
        .set(opt)
        .from(element)
        .save()
        .then(() => {
          setIsExporting(false);
          toast.success('PDF 다운로드가 완료되었습니다.');
        })
        .catch(() => {
          setIsExporting(false);
          toast.error('PDF 생성 중 오류가 발생했습니다.');
        });
    }, 80);
  };

  // Excel Export
  const downloadExcel = () => {
    try {
      setIsExporting(true);
      const wb = XLSX.utils.book_new();

      // 1. 종합 현황 (Summary)
      const summaryData = [
        ['주간 업무 보고서 요약'],
        ['기간', `${format(weekStart, 'yyyy-MM-dd')} ~ ${format(weekEnd, 'yyyy-MM-dd')}`],
        ['보고 제출', `${submittedCount} / ${teams.length}개 팀`],
        ['진행 사항', `${progressCount}건`],
        ['발생 이슈 (미완료)', `${activeCriticalIssues.length}건`],
        ['차주 계획', `${planCount}건`],
      ];
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
      XLSX.utils.book_append_sheet(wb, wsSummary, '종합 요약');

      // 2. 주요 이슈 (미완료 Issues 기준)
      const issuesData = [['소속 팀', '이슈 제목', '이슈 상세내용', '우선순위', '상태']];
      activeCriticalIssues.forEach((issue) => {
        issuesData.push([
          issue.teamName || '',
          issue.title,
          issue.description || '',
          issue.priority,
          issue.status,
        ]);
      });
      const wsIssues = XLSX.utils.aoa_to_sheet(issuesData);
      XLSX.utils.book_append_sheet(wb, wsIssues, '주요 이슈');

      // 3. 주간 업데이트 상세 (Tasks)
      const tasksData = [['소속 팀', '구분', '제목', '상세내용', '진척도(%)', '담당자']];
      weeklyUpdates.forEach((update) => {
        update.tasks?.forEach((task) => {
          tasksData.push([
            update.team?.name || '',
            task.task_type === 'progress' ? '진행' : task.task_type === 'issue' ? '이슈' : '계획',
            task.title,
            task.description || '',
            task.progress_percentage.toString(),
            task.assignee_name || '',
          ]);
        });
      });
      const wsTasks = XLSX.utils.aoa_to_sheet(tasksData);
      XLSX.utils.book_append_sheet(wb, wsTasks, '주간 업데이트 상세');

      // 4. 프로젝트 M-Plan (Mobilizations)
      const mplanData = [['프로젝트명', '투입 단계(Phase)', '투입 인원', '역할 설명', '시작일', '종료일']];
      mobilizations.forEach((mob) => {
        mplanData.push([
          mob.project?.name || '',
          mob.phase?.phase_name || '전체',
          mob.user?.full_name || '',
          mob.role_description || '',
          mob.start_date || '',
          mob.end_date || '',
        ]);
      });
      const wsMPlan = XLSX.utils.aoa_to_sheet(mplanData);
      XLSX.utils.book_append_sheet(wb, wsMPlan, '프로젝트 투입(M-Plan)');

      XLSX.writeFile(wb, `Weekly_Report_Data_${format(weekStart, 'yyyyMMdd')}.xlsx`);
      toast.success('엑셀 다운로드가 완료되었습니다.');
    } catch (e) {
      console.error(e);
      toast.error('엑셀 생성에 실패했습니다.');
    } finally {
      setIsExporting(false);
    }
  };

  // 설명: 주요 이슈를 미완료(활성) 이슈와 완료(보관함) 이슈로 분리합니다
  const allIssues = weeklyUpdates.flatMap((update) => {
    return (update.tasks || [])
      .filter((t) => t.task_type === 'issue')
      .map((t) => ({
        ...t,
        teamId: update.team_id || null,
        teamName: update.team?.name || update.project?.name || '공통/미지정',
      }));
  });
  const activeCriticalIssues = allIssues.filter((t) => t.status !== 'completed');
  const completedCriticalIssues = allIssues.filter((t) => t.status === 'completed');

  const progressCount = weeklyUpdates.reduce(
    (sum, u) => sum + (u.tasks?.filter((t) => t.task_type === 'progress').length || 0),
    0
  );
  const issueCount = activeCriticalIssues.length;
  const planCount = weeklyUpdates.reduce(
    (sum, u) => sum + (u.tasks?.filter((t) => t.task_type === 'plan').length || 0),
    0
  );
  // 설명: 현재 활성 팀 목록 기준으로 제출률을 정확히 계산합니다
  const activeTeamIdSet = new Set(teams.map((t) => t.id));
  const submittedTeams = new Set(
    weeklyUpdates
      .filter((u) => (u.status === 'submitted' || u.status === 'reviewed') && u.team_id && activeTeamIdSet.has(u.team_id))
      .map((u) => u.team_id)
  );
  const submittedCount = submittedTeams.size;

  // 설명: 팀/프로젝트 카드 내 개별 업무 옆에 표시되는 빠른 액션(완료/수정/삭제) 버튼 묶음
  const renderTaskInlineActions = (
    task: Task,
    teamId: string | null,
    cardTitle: string,
    allowComplete: boolean
  ) => {
    if (!showEditControls) return null;

    return (
      <span className="inline-flex items-center gap-1 ml-2 align-middle print:hidden">
        {allowComplete && task.status !== 'completed' && (
          <button
            type="button"
            onClick={() => handleCompleteTask(task)}
            title="완료 처리"
            className="p-1 rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 transition"
          >
            <Check className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => openEditTaskModal(task, teamId, cardTitle)}
          title="수정"
          className="p-1 rounded-md bg-sky-50 text-sky-600 hover:bg-sky-100 border border-sky-200 transition"
        >
          <Edit2 className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => handleDeleteTaskItem(task)}
          title="삭제"
          className="p-1 rounded-md bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 transition"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </span>
    );
  };

  // 설명: 팀별 또는 프로젝트 전용 주간업무 상세 카드를 공통으로 렌더링합니다
  const renderUpdateDetailCard = (
    update: WeeklyUpdate,
    cardTitle: string,
    cardSubtitle: string,
    prevUpdate: WeeklyUpdate | undefined
  ) => {
    const teamTasks = update.tasks || [];
    const progressList = teamTasks.filter((t) => t.task_type === 'progress');
    const issueList = teamTasks.filter((t) => t.task_type === 'issue');
    const planList = teamTasks.filter((t) => t.task_type === 'plan');
    const prevPlanList = (prevUpdate?.tasks || []).filter((t) => t.task_type === 'plan');

    return (
      <div
        key={update.id}
        className="border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm hover:border-slate-300 transition break-inside-avoid"
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-baseline gap-2">
            <h3 className="text-base font-black text-slate-900">{cardTitle}</h3>
            <span className="text-[11px] text-slate-500">{cardSubtitle}</span>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-100 rounded">
            보고 제출완료
          </span>
        </div>

        {showComparisonMode ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-50/50 p-4 rounded-xl border border-slate-100/50">
            {/* 상단 1행: 지난주 계획 vs 이번주 실적 */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <h4 className="text-xs font-bold text-slate-700 flex items-center gap-2 border-b border-slate-100 pb-2">
                <Calendar className="h-4 w-4 text-slate-400" /> [지난주] 차주 계획 (Plan)
              </h4>
              {prevPlanList.length === 0 ? (
                <p className="text-[11px] text-slate-400">지난주 계획이 없습니다.</p>
              ) : (
                <ul className="space-y-2.5">
                  {prevPlanList.map((t) => (
                    <li key={t.id} className="text-[11px] text-slate-600 space-y-1">
                      <div className="flex items-start gap-1.5">
                        <span className="text-slate-300 mt-0.5">•</span>
                        <span className="font-bold text-slate-700">{t.title}</span>
                      </div>
                      {t.description && (
                        <div className="pl-3">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-3 bg-white p-4 rounded-xl border border-sky-200 shadow-sm relative overflow-hidden">
              <div className="flex items-center justify-between border-b border-sky-100 pb-2">
                <h4 className="text-xs font-bold text-sky-800 flex items-center gap-2">
                  <span className="px-1.5 py-0.5 bg-sky-100 text-sky-700 rounded text-[10px]">결과</span>{' '}
                  [이번주] 주요 진행 사항
                </h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'progress')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-sky-50 text-sky-700 hover:bg-sky-100 rounded-md border border-sky-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {progressList.length === 0 ? (
                <p className="text-[11px] text-slate-400">진행 업무가 없습니다.</p>
              ) : (
                <ul className="space-y-2.5">
                  {progressList.map((t) => (
                    <li key={t.id} className="text-[11px] text-slate-700 space-y-1">
                      <div className="flex flex-wrap items-start gap-1.5">
                        <span className="text-sky-400 mt-0.5">✓</span>
                        <span className={`font-extrabold text-slate-800 ${t.status === 'completed' ? 'line-through text-slate-400' : ''}`}>
                          {t.title}
                        </span>
                        {t.progress_percentage > 0 && (
                          <span className="text-[10px] text-sky-600 font-bold bg-sky-50 px-1 rounded">
                            ({t.progress_percentage}%)
                          </span>
                        )}
                        {renderTaskInlineActions(t, update.team_id, cardTitle, true)}
                      </div>
                      {t.description && (
                        <div className="pl-4">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 하단 2행: 이번주 이슈 vs 새로운 차주 계획 */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-rose-100 shadow-sm">
              <div className="flex items-center justify-between border-b border-rose-50 pb-2">
                <h4 className="text-xs font-bold text-rose-800 flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span> [이번주] 발생 이슈 및 지연
                </h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'issue')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-md border border-rose-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {issueList.length === 0 ? (
                <p className="text-[11px] text-slate-400">특이사항이 없습니다.</p>
              ) : (
                <ul className="space-y-2.5">
                  {issueList.map((t) => (
                    <li key={t.id} className="text-[11px] text-slate-700 space-y-1">
                      <div className="flex flex-wrap items-start gap-1.5">
                        <span className="text-rose-400 mt-0.5">!</span>
                        <span className={`font-bold text-slate-800 ${t.status === 'completed' ? 'line-through text-slate-400' : ''}`}>
                          {t.title}
                        </span>
                        {t.status === 'completed' && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 bg-emerald-50 text-emerald-700 rounded">
                            완료
                          </span>
                        )}
                        {renderTaskInlineActions(t, update.team_id, cardTitle, true)}
                      </div>
                      {t.description && (
                        <div className="pl-3">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-3 bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
              <div className="flex items-center justify-between border-b border-emerald-50 pb-2">
                <h4 className="text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> [새로운 계획] 차주(Next) 계획
                </h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'plan')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-md border border-emerald-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {planList.length === 0 ? (
                <p className="text-[11px] text-slate-400">계획된 업무가 없습니다.</p>
              ) : (
                <ul className="space-y-2.5">
                  {planList.map((t) => (
                    <li key={t.id} className="text-[11px] text-slate-700 space-y-1">
                      <div className="flex flex-wrap items-start gap-1.5">
                        <span className="text-emerald-400 mt-0.5">→</span>
                        <span className="font-bold text-slate-800">{t.title}</span>
                        {renderTaskInlineActions(t, update.team_id, cardTitle, false)}
                      </div>
                      {t.description && (
                        <div className="pl-4">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* 주요 진행 사항 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between bg-sky-50 px-2 py-1 rounded">
                <h4 className="text-xs font-bold text-sky-700">✓ 주요 진행 사항</h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'progress')}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-white text-sky-700 hover:bg-sky-100 rounded border border-sky-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {progressList.length === 0 ? (
                <p className="text-[11px] text-slate-400 pl-2">진행 업무가 없습니다.</p>
              ) : (
                <ul className="space-y-2 pl-2">
                  {progressList.map((t) => (
                    <li key={t.id} className="text-xs text-slate-700 list-disc list-inside space-y-0.5">
                      <span className={`font-bold text-slate-800 ${t.status === 'completed' ? 'line-through text-slate-400' : ''}`}>
                        {t.title}
                      </span>
                      {t.progress_percentage > 0 && (
                        <span className="ml-1 text-[10px] text-sky-600 font-semibold">
                          ({t.progress_percentage}%)
                        </span>
                      )}
                      {renderTaskInlineActions(t, update.team_id, cardTitle, true)}
                      {t.description && (
                        <div className="pl-4">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 주요 이슈 및 장해요인 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between bg-rose-50 px-2 py-1 rounded">
                <h4 className="text-xs font-bold text-rose-700">✓ 주요 이슈 및 장해요인</h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'issue')}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-white text-rose-700 hover:bg-rose-100 rounded border border-rose-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {issueList.length === 0 ? (
                <p className="text-[11px] text-slate-400 pl-2">특이사항이 없습니다.</p>
              ) : (
                <ul className="space-y-2 pl-2">
                  {issueList.map((t) => (
                    <li key={t.id} className="text-xs text-slate-700 list-disc list-inside space-y-0.5">
                      <span className={`font-bold text-slate-800 ${t.status === 'completed' ? 'line-through text-slate-400' : ''}`}>
                        {t.title}
                      </span>
                      {t.status === 'completed' && (
                        <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 rounded">
                          완료
                        </span>
                      )}
                      {renderTaskInlineActions(t, update.team_id, cardTitle, true)}
                      {t.description && (
                        <div className="pl-4">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 차주 주요 업무 계획 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between bg-emerald-50 px-2 py-1 rounded">
                <h4 className="text-xs font-bold text-emerald-700">✓ 차주 주요 업무 계획</h4>
                {showEditControls && (
                  <button
                    type="button"
                    onClick={() => openAddTaskModal(update.id, update.team_id, cardTitle, 'plan')}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-white text-emerald-700 hover:bg-emerald-100 rounded border border-emerald-200 transition print:hidden"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                )}
              </div>
              {planList.length === 0 ? (
                <p className="text-[11px] text-slate-400 pl-2">계획 업무가 없습니다.</p>
              ) : (
                <ul className="space-y-2 pl-2">
                  {planList.map((t) => (
                    <li key={t.id} className="text-xs text-slate-700 list-disc list-inside space-y-0.5">
                      <span className="font-bold text-slate-800">{t.title}</span>
                      {renderTaskInlineActions(t, update.team_id, cardTitle, false)}
                      {t.description && (
                        <div className="pl-4">
                          <RichTextViewer content={t.description} className="text-[11px] text-slate-500" />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* 주차 탐색 및 액션 바 */}
      <div className="flex flex-col xl:flex-row items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-100 shadow-sm print:hidden">
        <div className="flex items-center gap-2">
          <button onClick={handlePrevWeek} className="p-2 hover:bg-slate-100 rounded-xl transition text-slate-600">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 rounded-xl border border-slate-100 text-sm font-bold text-slate-800">
            <Calendar className="h-4 w-4 text-sky-500" />
            <span>
              {format(weekStart, 'yyyy년 MM월 dd일')} ~ {format(weekEnd, 'MM월 dd일')}
            </span>
          </div>
          <button onClick={handleNextWeek} className="p-2 hover:bg-slate-100 rounded-xl transition text-slate-600">
            <ChevronRight className="h-5 w-5" />
          </button>
          <button
            onClick={handleCurrentWeek}
            className="text-xs font-bold text-sky-600 hover:bg-sky-50 px-2.5 py-1.5 rounded-lg transition"
          >
            이번 주
          </button>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          {/* 설명: 회의 중 즉시 수정 및 완료 처리를 켜고 끄는 토글 버튼 */}
          <button
            type="button"
            onClick={() => setIsEditMode((prev) => !prev)}
            className={`inline-flex items-center px-4 py-2 text-sm font-bold rounded-xl border transition gap-2 shadow-sm ${
              isEditMode
                ? 'bg-sky-600 text-white border-sky-600 shadow-sky-600/20'
                : 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100'
            }`}
          >
            <Pencil className="h-4 w-4" />
            {isEditMode ? '회의 수정 모드 끄기' : '✏️ 회의 수정 모드'}
          </button>
          <button
            onClick={() => setShowComparisonMode(!showComparisonMode)}
            className={`inline-flex items-center px-4 py-2 text-sm font-bold rounded-xl border transition gap-2 shadow-sm ${
              showComparisonMode
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-indigo-600/20'
                : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
            }`}
          >
            <ArrowRightLeft className="h-4 w-4" />
            {showComparisonMode ? '비교 모드 닫기' : '📊 2주간 비교 모드'}
          </button>
          <button
            onClick={downloadExcel}
            disabled={isExporting}
            className="inline-flex items-center px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl gap-2 shadow transition active:scale-95 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" /> 엑셀 다운로드
          </button>
          <button
            onClick={downloadPDF}
            disabled={isExporting}
            className="inline-flex items-center px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-xl gap-2 shadow transition active:scale-95 disabled:opacity-50"
          >
            <Download className="h-4 w-4" /> PDF 다운로드
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl gap-2 shadow transition active:scale-95"
          >
            <Printer className="h-4 w-4" /> 인쇄
          </button>
        </div>
      </div>

      {/* 설명: 회의 수정 모드가 활성화된 동안 안내 배너를 표시합니다 (PDF 및 인쇄 시 자동 숨김) */}
      {showEditControls && (
        <div className="bg-sky-50 border border-sky-200 text-sky-900 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-medium print:hidden">
          <div className="flex items-center gap-2">
            <Pencil className="h-4 w-4 text-sky-600 shrink-0" />
            <span>
              <strong>회의 수정 모드 활성화 중:</strong> 보고서 각 항목을 바로 추가·수정하거나 완료(✓) 처리할 수 있습니다. 이슈를 완료하면 연동된 Pending 항목도 자동 완료되어 완료 보관함으로 이동합니다.
            </span>
          </div>
          <span className="text-[11px] text-sky-700 font-bold shrink-0">PDF / 인쇄 시 편집 버튼 자동 숨김</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-96">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-sky-500"></div>
        </div>
      ) : (
        <div
          id="report-content"
          ref={reportRef}
          className="bg-white rounded-3xl border border-slate-100 shadow-lg p-6 sm:p-10 space-y-10 print:border-0 print:shadow-none print:p-0"
        >
          <div className="text-center pb-8 border-b-2 border-slate-900/10 space-y-2 relative">
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">주 간 업 무 보 고 서</h1>
            <p className="text-sm sm:text-base font-bold text-slate-500">
              기간: {format(weekStart, 'yyyy년 MM월 dd일')} ~ {format(weekEnd, 'MM월 dd일')}
            </p>
            <div className="absolute right-0 bottom-2 text-xs font-semibold text-slate-400 print:hidden">
              제출률: {submittedCount} / {teams.length}개 팀
            </div>
          </div>

          {/* Ⅰ. 종합 현황 요약 */}
          <div className="space-y-4">
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 border-l-4 border-slate-900 pl-2">
              Ⅰ. 종합 현황 요약
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-50 rounded-2xl p-5 border border-slate-100">
              <div className="text-center space-y-1">
                <p className="text-xs font-bold text-slate-400">보고 제출</p>
                <p className="text-2xl font-black text-slate-800">
                  {submittedCount} <span className="text-xs font-semibold text-slate-500">/ {teams.length}</span>
                </p>
              </div>
              <div className="text-center space-y-1 border-l border-slate-200">
                <p className="text-xs font-bold text-slate-400">진행 사항</p>
                <p className="text-2xl font-black text-sky-600">{progressCount}건</p>
              </div>
              <div className="text-center space-y-1 border-l border-slate-200">
                <p className="text-xs font-bold text-slate-400">발생 이슈</p>
                <p className="text-2xl font-black text-rose-500">{issueCount}건</p>
                {completedCriticalIssues.length > 0 && (
                  <p className="text-[11px] font-semibold text-emerald-600">
                    (완료 {completedCriticalIssues.length}건)
                  </p>
                )}
              </div>
              <div className="text-center space-y-1 border-l border-slate-200">
                <p className="text-xs font-bold text-slate-400">차주 계획</p>
                <p className="text-2xl font-black text-emerald-600">{planCount}건</p>
              </div>
            </div>
          </div>

          {/* Ⅱ. 주요 이슈 및 장애 리스크 */}
          <div className="space-y-4">
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 border-l-4 border-rose-500 pl-2">
              Ⅱ. 주요 이슈 및 장애 리스크
            </h2>
            {activeCriticalIssues.length === 0 ? (
              <div className="p-4 bg-slate-50/50 border border-slate-100 rounded-xl text-center text-xs text-slate-500">
                이번 주차에 진행 중인 미완료 지연/이슈 사항이 없습니다.
              </div>
            ) : (
              <div className="border border-rose-100 rounded-2xl overflow-hidden shadow-sm print:border-0 print:shadow-none">
                <table className="w-full table-fixed divide-y divide-rose-100 text-left text-xs">
                  <thead className="bg-rose-50/50 font-bold text-rose-700">
                    <tr>
                      <th className="px-3 py-3 w-[15%]">소속 팀</th>
                      <th className={`px-3 py-3 ${showEditControls ? 'w-[43%]' : 'w-[55%]'}`}>이슈 사항</th>
                      <th className="px-3 py-3 w-[13%] text-center">우선순위</th>
                      <th className="px-3 py-3 w-[12%] text-center">상태</th>
                      {showEditControls && (
                        <th className="px-3 py-3 w-[17%] text-center print:hidden">관리</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100 bg-white">
                    {activeCriticalIssues.map((issue) => (
                      <tr key={issue.id} className="hover:bg-rose-50/10">
                        <td className="px-3 py-3 font-bold text-slate-900 truncate">{issue.teamName}</td>
                        <td className="px-3 py-3 space-y-1 break-words">
                          <p className="font-bold text-slate-800">{issue.title}</p>
                          {/* 설명: 리치 텍스트 뷰어로 이슈 세부 내용 렌더링 */}
                          {issue.description && (
                            <RichTextViewer content={issue.description} className="text-slate-500 text-xs mt-1" />
                          )}
                        </td>
                        <td className="px-3 py-3 text-center">
                          <span
                            className={`px-1.5 py-0.5 font-bold rounded ${
                              issue.priority === 'high'
                                ? 'bg-red-100 text-red-700'
                                : issue.priority === 'medium'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {issue.priority === 'high' ? '높음' : issue.priority === 'medium' ? '중간' : '낮음'}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-center">
                          <span
                            className={`px-1.5 py-0.5 font-bold rounded ${
                              issue.status === 'blocked'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {issue.status === 'blocked' ? '지연' : '진행'}
                          </span>
                        </td>
                        {showEditControls && (
                          <td className="px-2 py-3 text-center print:hidden">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleCompleteTask(issue)}
                                title="완료 처리 (Pending 자동 완료)"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition"
                              >
                                <Check className="h-3 w-3" /> 완료
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditTaskModal(issue, issue.teamId, issue.teamName)}
                                title="수정"
                                className="p-1.5 text-sky-600 hover:bg-sky-50 border border-sky-200 rounded-lg transition"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTaskItem(issue)}
                                title="삭제"
                                className="p-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg transition"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 설명: 이번 주차에 완료된 이슈를 접이식으로 확인하고 필요 시 복구할 수 있는 보관함 */}
            {!isExporting && completedCriticalIssues.length > 0 && (
              <div className="border border-emerald-200/70 bg-emerald-50/30 rounded-2xl overflow-hidden print:hidden">
                <button
                  type="button"
                  onClick={() => setShowCompletedIssues((prev) => !prev)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-emerald-800 hover:bg-emerald-50/60 transition"
                >
                  <span className="flex items-center gap-2">
                    <Archive className="h-4 w-4 text-emerald-600" />
                    완료된 이슈 보관함 ({completedCriticalIssues.length}건)
                  </span>
                  {showCompletedIssues ? (
                    <ChevronUp className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-emerald-600" />
                  )}
                </button>
                {showCompletedIssues && (
                  <div className="divide-y divide-emerald-100 bg-white px-4 py-2">
                    {completedCriticalIssues.map((issue) => (
                      <div
                        key={issue.id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-700 font-bold rounded text-[10px]">
                              완료
                            </span>
                            <span className="font-bold text-slate-600">{issue.teamName}</span>
                            <span className="font-bold text-slate-500 line-through truncate">
                              {issue.title}
                            </span>
                          </div>
                          {issue.description && (
                            <RichTextViewer content={issue.description} className="text-slate-400 text-[11px]" />
                          )}
                        </div>
                        {showEditControls && (
                          <button
                            type="button"
                            onClick={() => handleReopenTask(issue)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg shrink-0 transition"
                          >
                            <RotateCcw className="h-3 w-3" /> 완료 해제(복구)
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Ⅲ. 중점 관리 Pending 항목 */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 border-l-4 border-amber-500 pl-2">
                Ⅲ. 중점 관리 Pending 항목
              </h2>
              {showEditControls && (
                <button
                  type="button"
                  onClick={openAddPendingModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl shadow-sm transition print:hidden"
                >
                  <Plus className="h-3.5 w-3.5" /> Pending 추가
                </button>
              )}
            </div>
            {highPriorityPending.length === 0 ? (
              <div className="p-4 bg-slate-50/50 border border-slate-100 rounded-xl text-center text-xs text-slate-500">
                추적 중인 중요 Pending 과제가 없습니다.
              </div>
            ) : (
              <div className="border border-slate-100 rounded-2xl overflow-hidden shadow-sm print:border-0 print:shadow-none">
                <table className="w-full table-fixed divide-y divide-slate-100 text-left text-xs">
                  <thead className="bg-slate-50 font-bold text-slate-700">
                    <tr>
                      <th className="px-3 py-3 w-[10%]">ID</th>
                      <th className="px-3 py-3 w-[14%]">담당 부서</th>
                      <th className={`px-3 py-3 ${showEditControls ? 'w-[36%]' : 'w-[48%]'}`}>업무 내용</th>
                      <th className="px-3 py-3 w-[11%]">담당자</th>
                      <th className="px-3 py-3 w-[12%] text-center">목표 기한</th>
                      {showEditControls && (
                        <th className="px-3 py-3 w-[17%] text-center print:hidden">관리</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {highPriorityPending.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/50">
                        <td className="px-3 py-3 font-bold text-amber-700 truncate">{item.item_id}</td>
                        <td className="px-3 py-3 font-bold text-slate-800 truncate">{item.team?.name}</td>
                        <td className="px-3 py-3 space-y-1 break-words">
                          <p className="font-bold text-slate-800">{item.title}</p>
                          {/* 설명: 리치 텍스트 뷰어로 Pending 세부 내용 렌더링 */}
                          {item.description && (
                            <RichTextViewer content={item.description} className="text-slate-500 text-xs mt-1" />
                          )}
                        </td>
                        <td className="px-3 py-3 font-semibold text-slate-700">
                          {item.assignee?.full_name || '미배정'}
                        </td>
                        <td className="px-3 py-3 text-center font-bold text-rose-600">
                          {item.target_date || '-'}
                        </td>
                        {showEditControls && (
                          <td className="px-2 py-3 text-center print:hidden">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleCompletePending(item)}
                                title="완료 처리 (완료 보관함 저장)"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition"
                              >
                                <Check className="h-3 w-3" /> 완료
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditPendingModal(item)}
                                title="수정"
                                className="p-1.5 text-sky-600 hover:bg-sky-50 border border-sky-200 rounded-lg transition"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePending(item)}
                                title="삭제"
                                className="p-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg transition"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 설명: 완료 처리된 Pending 항목 최근 이력을 보고서 화면에서도 접이식으로 확인 및 복구 가능 */}
            {!isExporting && completedPendingList.length > 0 && (
              <div className="border border-slate-200 bg-slate-50/60 rounded-2xl overflow-hidden print:hidden">
                <button
                  type="button"
                  onClick={() => setShowCompletedPending((prev) => !prev)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-slate-700 hover:bg-slate-100/70 transition"
                >
                  <span className="flex items-center gap-2">
                    <Archive className="h-4 w-4 text-emerald-600" />
                    최근 완료된 Pending 보관함 ({completedPendingList.length}건)
                  </span>
                  {showCompletedPending ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </button>
                {showCompletedPending && (
                  <div className="divide-y divide-slate-100 bg-white px-4 py-2 max-h-80 overflow-y-auto">
                    {completedPendingList.map((item) => (
                      <div
                        key={item.id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-700 font-bold rounded text-[10px]">
                            {item.item_id}
                          </span>
                          <span className="font-bold text-slate-600">{item.team?.name}</span>
                          <span className="font-semibold text-slate-500 line-through truncate">
                            {item.title}
                          </span>
                          {item.completed_date && (
                            <span className="text-[11px] text-emerald-600 font-medium">
                              ({item.completed_date} 완료)
                            </span>
                          )}
                        </div>
                        {showEditControls && (
                          <button
                            type="button"
                            onClick={() => handleReopenPending(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg shrink-0 transition"
                          >
                            <RotateCcw className="h-3 w-3" /> 복구
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Ⅳ. 팀 / TF팀 주간업무 상세 사항 */}
          <div className="space-y-6 break-before-page">
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 border-l-4 border-slate-900 pl-2">
              Ⅳ. 팀 / TF팀 주간업무 상세 사항
            </h2>
            <div className="space-y-8">
              {teams.map((team) => {
                const teamUpdates = weeklyUpdates.filter(
                  (u) => u.team_id === team.id && u.status !== 'draft'
                );

                if (teamUpdates.length === 0) {
                  return (
                    <div
                      key={team.id}
                      className="border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm hover:border-slate-300 transition break-inside-avoid"
                    >
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <div className="flex items-baseline gap-2">
                          <h3 className="text-base font-black text-slate-900">{team.name}</h3>
                          <span className="text-[11px] text-slate-500">
                            {team.description || '주간 업무 회의 보고'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {showEditControls && (
                            <button
                              type="button"
                              onClick={() => handleStartTeamReportAndAddTask(team)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-sky-500 hover:bg-sky-600 text-white rounded-lg transition print:hidden"
                            >
                              <Plus className="h-3 w-3" /> 업무 추가 (즉시 보고 시작)
                            </button>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-100 text-slate-400 rounded">
                            미제출
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 py-4 text-center">
                        이번 주차에 등록된 업무 상세 사항이 없습니다.
                      </p>
                    </div>
                  );
                }

                return teamUpdates.map((update) => {
                  // 일반 팀(이름이 '팀'으로 끝나는 경우)인지 확인
                  const isCommonTeam = team.name.endsWith('팀');
                  const titleSuffix =
                    isCommonTeam && update.project && update.project.name !== team.name
                      ? ` - ${update.project.name}`
                      : '';

                  const prevUpdate = prevWeeklyUpdates.find(
                    (u) => u.team_id === team.id && u.project_id === update.project_id
                  );

                  return renderUpdateDetailCard(
                    update,
                    `${team.name}${titleSuffix}`,
                    team.description || '주간 업무 회의 보고',
                    prevUpdate
                  );
                });
              })}

              {/* 프로젝트 전용 업데이트 (팀 없는 경우) */}
              {weeklyUpdates
                .filter((u) => !u.team_id && u.project_id)
                .map((update) => {
                  const title = update.project ? update.project.name : '알 수 없는 프로젝트';
                  const prevUpdate = prevWeeklyUpdates.find(
                    (u) => !u.team_id && u.project_id === update.project_id
                  );

                  return renderUpdateDetailCard(
                    update,
                    title,
                    '프로젝트 공통 보고 (팀 미지정)',
                    prevUpdate
                  );
                })}

              {/* 설명: 목록에서 숨김(보관) 처리된 팀이라도 해당 주차에 제출된 과거 기록이 있으면 보존하여 표시합니다 */}
              {weeklyUpdates
                .filter((u) => u.team_id && !activeTeamIdSet.has(u.team_id))
                .map((update) => {
                  const archivedTeamName = update.team?.name || update.project?.name || '보관된 팀';
                  const isCommonTeam = archivedTeamName.endsWith('팀');
                  const titleSuffix =
                    isCommonTeam && update.project && update.project.name !== archivedTeamName
                      ? ` - ${update.project.name}`
                      : '';
                  const prevUpdate = prevWeeklyUpdates.find(
                    (u) => u.team_id === update.team_id && u.project_id === update.project_id
                  );

                  return renderUpdateDetailCard(
                    update,
                    `${archivedTeamName}${titleSuffix}`,
                    '종료/보관 팀 과거 기록',
                    prevUpdate
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* 설명: 회의 중 업무(진행/이슈/계획) 즉시 등록·수정 모달 */}
      <ReportTaskModal
        isOpen={taskModalOpen}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        weeklyUpdateId={taskModalUpdateId}
        teamId={taskModalTeamId}
        teamName={taskModalTeamName}
        defaultTaskType={taskModalDefaultType}
        editingTask={editingTask}
        members={members}
        onSaved={() => fetchReportData(true)}
      />

      {/* 설명: 회의 중 Pending 항목 즉시 등록·수정 모달 */}
      <ReportPendingModal
        isOpen={pendingModalOpen}
        onClose={() => {
          setPendingModalOpen(false);
          setEditingPending(null);
        }}
        teams={teams}
        members={members}
        editingItem={editingPending}
        onSaved={() => fetchReportData(true)}
      />
    </div>
  );
};

export default WeeklyReport;

// 설명: 주간업무보고서 화면에서 회의 진행 중 즉시 업무(Task) 및 Pending 항목을 등록/수정하는 모달 컴포넌트

import React, { useEffect, useState } from 'react';
import { X, Save, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { createTask, updateTask } from '@/services/taskService';
import { createPendingItem, updatePendingItem } from '@/services/pendingService';
import {
  PendingItem,
  PendingStatus,
  PriorityLevel,
  Task,
  TaskStatus,
  TaskType,
  Team,
  UserProfile,
} from '@/types';
import { RichTextEditor } from '@/components/RichTextEditor';

// 설명: 보고서 내 업무(진행/이슈/계획) 빠른 등록·수정 모달 Props
interface ReportTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  weeklyUpdateId: string | null;
  teamId: string | null;
  teamName: string;
  defaultTaskType: TaskType;
  editingTask: Task | null;
  members: UserProfile[];
  onSaved: () => Promise<void> | void;
}

export const ReportTaskModal: React.FC<ReportTaskModalProps> = ({
  isOpen,
  onClose,
  weeklyUpdateId,
  teamId,
  teamName,
  defaultTaskType,
  editingTask,
  members,
  onSaved,
}) => {
  const [taskType, setTaskType] = useState<TaskType>(defaultTaskType);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<TaskStatus>('pending');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [isPendingTrack, setIsPendingTrack] = useState(false);
  const [saving, setSaving] = useState(false);

  // 설명: 모달이 열리거나 대상 작업이 바뀔 때 입력 폼 상태를 초기화합니다
  useEffect(() => {
    if (!isOpen) return;

    if (editingTask) {
      setTaskType(editingTask.task_type);
      setTitle(editingTask.title || '');
      setDescription(editingTask.description || '');
      setAssignedTo(editingTask.assigned_to || '');
      setAssigneeName(editingTask.assignee_name || '');
      setProgress(editingTask.progress_percentage ?? 0);
      setStatus(editingTask.status);
      setPriority(editingTask.priority);
      setIsPendingTrack(false);
    } else {
      setTaskType(defaultTaskType);
      setTitle('');
      setDescription('');
      setAssignedTo('');
      setAssigneeName('');
      setProgress(defaultTaskType === 'progress' ? 50 : 0);
      setStatus(defaultTaskType === 'issue' ? 'blocked' : 'in_progress');
      setPriority(defaultTaskType === 'issue' ? 'high' : 'medium');
      setIsPendingTrack(defaultTaskType === 'issue' && Boolean(teamId));
    }
  }, [isOpen, editingTask, defaultTaskType, teamId]);

  // 설명: 업무 구분 변경 시 신규 등록이면 이슈 유형에 맞춰 Pending 연동 기본값을 반영합니다
  const handleTaskTypeChange = (nextType: TaskType) => {
    setTaskType(nextType);
    if (!editingTask) {
      setIsPendingTrack(nextType === 'issue' && Boolean(teamId));
      if (nextType === 'issue' && status !== 'completed') {
        setStatus('blocked');
      }
    }
  };

  // 설명: 진행률 변경 시 100% 도달 여부에 맞춰 상태를 자동으로 연동합니다
  const handleProgressChange = (nextProgress: number) => {
    const clamped = Math.max(0, Math.min(100, nextProgress));
    setProgress(clamped);
    if (clamped === 100) {
      setStatus('completed');
    } else if (status === 'completed') {
      setStatus('in_progress');
    }
  };

  // 설명: 상태 변경 시 완료 상태이면 진행률을 100%로 자동 맞춤 처리합니다
  const handleStatusChange = (nextStatus: TaskStatus) => {
    setStatus(nextStatus);
    if (nextStatus === 'completed') {
      setProgress(100);
    } else if (progress === 100) {
      setProgress(50);
    }
  };

  // 설명: 작성된 업무 항목을 저장하고 필요 시 Pending 항목으로 자동 연동합니다
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('제목을 입력해주세요.');
      return;
    }
    if (!weeklyUpdateId && !editingTask) {
      toast.error('주간 보고서 정보를 찾을 수 없습니다.');
      return;
    }

    const selectedMember = members.find((m) => m.id === assignedTo);
    const finalAssigneeName =
      assigneeName.trim() || selectedMember?.full_name || selectedMember?.email || '';

    const finalStatus: TaskStatus =
      progress === 100 ? 'completed' : status === 'completed' ? 'in_progress' : status;

    try {
      setSaving(true);

      if (editingTask) {
        await updateTask(editingTask.id, {
          weekly_update_id: editingTask.weekly_update_id,
          task_type: taskType,
          title: title.trim(),
          description: description.trim(),
          progress_percentage: progress,
          assigned_to: assignedTo || undefined,
          assignee_name: finalAssigneeName,
          status: finalStatus,
          priority,
        });
        toast.success(
          finalStatus === 'completed' && taskType === 'issue'
            ? '이슈가 완료 처리되어 완료 항목 보관함으로 이동했습니다.'
            : '보고서 항목이 수정되었습니다.'
        );
      } else {
        const created = await createTask({
          weekly_update_id: weeklyUpdateId!,
          task_type: taskType,
          title: title.trim(),
          description: description.trim(),
          progress_percentage: progress,
          assigned_to: assignedTo || undefined,
          assignee_name: finalAssigneeName,
          status: finalStatus,
          priority,
        });

        // 설명: 이슈 등록 시 Pending 추적 연동이 켜져 있으면 Pending 항목을 함께 생성합니다
        if (isPendingTrack && created && teamId) {
          try {
            let pendingStatus: PendingStatus = 'pending';
            if (finalStatus === 'in_progress') pendingStatus = 'in_progress';
            else if (finalStatus === 'completed') pendingStatus = 'completed';
            else if (finalStatus === 'blocked') pendingStatus = 'waiting';
            else if (finalStatus === 'cancelled') pendingStatus = 'cancelled';

            await createPendingItem({
              team_id: teamId,
              title: title.trim(),
              description: description.trim(),
              assigned_to: assignedTo || undefined,
              assignee_name: finalAssigneeName,
              status: pendingStatus,
              priority,
              related_task_id: created.id,
              notes: '주간업무보고서 회의 중 자동 연동됨',
            });
            toast.success('새 항목과 함께 중점 관리 Pending이 등록되었습니다.');
          } catch (pendingErr) {
            console.error('Pending 자동 연동 실패:', pendingErr);
            toast.error('업무는 추가되었으나 Pending 연동에 실패했습니다.');
          }
        } else {
          toast.success('새 업무 항목이 보고서에 추가되었습니다.');
        }
      }

      await onSaved();
      onClose();
    } catch (err: any) {
      console.error('보고서 항목 저장 실패:', err);
      toast.error(err?.message || '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm print:hidden">
      <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-100 overflow-hidden animate-zoomIn">
        {/* 모달 헤더 */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-bold text-slate-900 text-base">
              {editingTask ? '보고서 항목 즉시 수정' : '보고서 항목 즉시 추가'}
            </h3>
            {teamName && (
              <p className="text-xs text-slate-500 mt-0.5">대상 팀/프로젝트: {teamName}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 모달 입력 폼 */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">업무 구분 *</label>
              <select
                value={taskType}
                onChange={(e) => handleTaskTypeChange(e.target.value as TaskType)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="progress">주요 진행 사항</option>
                <option value="issue">주요 이슈 및 장해요인</option>
                <option value="plan">차주 주요 업무 계획</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">우선순위</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="high">높음 (High)</option>
                <option value="medium">중간 (Medium)</option>
                <option value="low">낮음 (Low)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">제목 *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="회의에서 논의된 업무 또는 이슈 제목을 입력하세요."
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              상세 내용 (서식 및 화면 캡처 Ctrl+V 지원)
            </label>
            <RichTextEditor
              value={description}
              onChange={(content) => setDescription(content)}
              placeholder="세부 내용이나 회의 중 결정된 사항을 입력하세요."
              minHeight="140px"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">담당자 선택</label>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="">미지정</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name || m.email}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                담당자 직접 입력 (선택)
              </label>
              <input
                type="text"
                value={assigneeName}
                onChange={(e) => setAssigneeName(e.target.value)}
                placeholder="외부 인원 등 직접 입력 시 기재"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                진행률 ({progress}%)
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={progress}
                  onChange={(e) => handleProgressChange(Number(e.target.value))}
                  className="flex-1 accent-sky-500"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={progress}
                  onChange={(e) => handleProgressChange(Number(e.target.value))}
                  className="w-16 px-2 py-1.5 border border-slate-200 rounded-lg text-xs text-center font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">진행 상태</label>
              <select
                value={status}
                onChange={(e) => handleStatusChange(e.target.value as TaskStatus)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="pending">대기 (Pending)</option>
                <option value="in_progress">진행중 (In Progress)</option>
                <option value="blocked">지연 / 이슈 (Blocked)</option>
                <option value="completed">완료 (Completed)</option>
              </select>
            </div>
          </div>

          {/* 설명: 신규 등록 시 중점 관리 Pending 자동 연동 여부 선택 */}
          {!editingTask && teamId && (
            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200/70 text-xs font-semibold text-amber-900 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isPendingTrack}
                onChange={(e) => setIsPendingTrack(e.target.checked)}
                className="rounded text-amber-600 focus:ring-amber-500 h-4 w-4"
              />
              <span>중점 관리 Pending 항목에도 자동 등록하여 추적하기</span>
            </label>
          )}

          {/* 하단 버튼 */}
          <div className="flex gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm rounded-xl transition disabled:opacity-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 bg-sky-500 hover:bg-sky-600 text-white font-semibold text-sm rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? '저장 중...' : '저장하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// 설명: 보고서 내 중점 관리 Pending 항목 빠른 등록·수정 모달 Props
interface ReportPendingModalProps {
  isOpen: boolean;
  onClose: () => void;
  teams: Team[];
  members: UserProfile[];
  editingItem: PendingItem | null;
  onSaved: () => Promise<void> | void;
}

export const ReportPendingModal: React.FC<ReportPendingModalProps> = ({
  isOpen,
  onClose,
  teams,
  members,
  editingItem,
  onSaved,
}) => {
  const [teamId, setTeamId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('high');
  const [status, setStatus] = useState<PendingStatus>('pending');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // 설명: 모달 오픈 시 수정 대상 항목 또는 기본값으로 폼을 초기화합니다
  useEffect(() => {
    if (!isOpen) return;

    if (editingItem) {
      setTeamId(editingItem.team_id || '');
      setTitle(editingItem.title || '');
      setDescription(editingItem.description || '');
      setAssignedTo(editingItem.assigned_to || '');
      setTargetDate(editingItem.target_date || '');
      setPriority(editingItem.priority);
      setStatus(editingItem.status);
      setNotes(editingItem.notes || '');
    } else {
      setTeamId(teams[0]?.id || '');
      setTitle('');
      setDescription('');
      setAssignedTo('');
      setTargetDate('');
      setPriority('high');
      setStatus('in_progress');
      setNotes('');
    }
  }, [isOpen, editingItem, teams]);

  // 설명: Pending 항목 등록 또는 수정 저장 (완료 상태 선택 시 자동 완료 보관함 처리)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamId || !title.trim()) {
      toast.error('소속 팀과 제목을 입력해주세요.');
      return;
    }

    try {
      setSaving(true);

      if (editingItem) {
        await updatePendingItem(editingItem.id, {
          team_id: teamId,
          title: title.trim(),
          description: description.trim(),
          assigned_to: assignedTo || undefined,
          target_date: targetDate || undefined,
          priority,
          status,
          notes: notes.trim(),
        });
        toast.success(
          status === 'completed'
            ? 'Pending 항목이 완료 처리되어 완료 항목 보관함에 저장되었습니다.'
            : 'Pending 항목이 수정되었습니다.'
        );
      } else {
        await createPendingItem({
          team_id: teamId,
          title: title.trim(),
          description: description.trim(),
          assigned_to: assignedTo || undefined,
          target_date: targetDate || undefined,
          priority,
          status,
          notes: notes.trim(),
        });
        toast.success('새 Pending 항목이 등록되었습니다.');
      }

      await onSaved();
      onClose();
    } catch (err: any) {
      console.error('Pending 저장 실패:', err);
      toast.error(err?.message || '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm print:hidden">
      <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-100 overflow-hidden animate-zoomIn">
        {/* 모달 헤더 */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between shrink-0">
          <h3 className="font-bold text-slate-900 text-base">
            {editingItem
              ? `Pending 항목 수정 (${editingItem.item_id})`
              : '새 Pending 항목 등록'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 모달 입력 폼 */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">소속 팀 *</label>
            <select
              required
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
            >
              <option value="">팀 선택</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">제목 *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Pending 안건 제목을 입력하세요."
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              설명 및 세부 계획 (화면 캡처 Ctrl+V 지원)
            </label>
            <RichTextEditor
              value={description}
              onChange={(content) => setDescription(content)}
              placeholder="세부적인 이슈 설명과 조치 계획을 작성하세요."
              minHeight="140px"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">담당자</label>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="">미배정</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name || m.email}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">목표 기한</label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">우선순위</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="high">높음 (High)</option>
                <option value="medium">중간 (Medium)</option>
                <option value="low">낮음 (Low)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">진행 상태</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PendingStatus)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
              >
                <option value="pending">접수 (Pending)</option>
                <option value="in_progress">조치중 (In Progress)</option>
                <option value="waiting">대기중 (Waiting)</option>
                <option value="completed">완료 (Completed)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">비고 및 메모</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="회의 중 특이사항이나 추가 메모를 입력하세요."
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
            />
          </div>

          {status === 'completed' && (
            <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>저장 시 미완료 목록에서 제외되고 완료 항목 보관함에 보관됩니다.</span>
            </div>
          )}

          {/* 하단 버튼 */}
          <div className="flex gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm rounded-xl transition disabled:opacity-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 bg-sky-500 hover:bg-sky-600 text-white font-semibold text-sm rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? '저장 중...' : '저장하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

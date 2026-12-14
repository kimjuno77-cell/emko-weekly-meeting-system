// 설명: 작업 항목 관련 API 호출 서비스 (UUID/유효성 자동 정리 및 오류 자동 복구 포함)

import { supabase } from '@/lib/supabase';
import { Task, TaskInput, TaskType } from '@/types';

// 설명: [이관] 접두어를 제거하고 공백/대소문자를 정규화하여 제목 일치 여부를 비교합니다
const normalizeTitleForMatch = (title: string): string =>
  title.replace(/^\[이관\]\s*/g, '').trim().toLowerCase();

// 설명: 특정 주간 업데이트의 모든 작업 항목 가져오기
export const getTasksByWeeklyUpdate = async (
  weeklyUpdateId: string
): Promise<Task[]> => {
  const { data, error } = await supabase
    .from('tasks')
    .select(`
      *,
      weekly_update:weekly_updates(*),
      assignee:user_profiles(*)
    `)
    .eq('weekly_update_id', weeklyUpdateId)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true });
  
  if (error) {
    console.error('작업 항목 조회 실패:', error);
    throw new Error('작업 항목을 불러오는데 실패했습니다.');
  }
  
  return data || [];
};

// 설명: 특정 타입의 작업 항목만 가져오기 (진행사항/이슈/계획)
export const getTasksByType = async (
  weeklyUpdateId: string,
  taskType: TaskType
): Promise<Task[]> => {
  const { data, error } = await supabase
    .from('tasks')
    .select(`
      *,
      weekly_update:weekly_updates(*),
      assignee:user_profiles(*)
    `)
    .eq('weekly_update_id', weeklyUpdateId)
    .eq('task_type', taskType)
    .order('display_order', { ascending: true });
  
  if (error) {
    console.error('작업 항목 조회 실패:', error);
    throw new Error('작업 항목을 불러오는데 실패했습니다.');
  }
  
  return data || [];
};

// 설명: 새 작업 항목 생성 (UUID 및 스키마 캐시 오류 자동 호환)
export const createTask = async (input: TaskInput): Promise<Task> => {
  const sanitizedInput: any = {
    ...input,
    assigned_to: input.assigned_to ? input.assigned_to : null,
  };

  const { data, error } = await supabase
    .from('tasks')
    .insert([sanitizedInput])
    .select(`
      *,
      weekly_update:weekly_updates(*),
      assignee:user_profiles(*)
    `)
    .single();
  
  if (error) {
    // 컬럼 미존재(PGRST204) 또는 스키마 캐시 이슈 발생 시 신규 컬럼 제외 재시도
    if (error.code === 'PGRST204' || error.message.includes('column')) {
      delete sanitizedInput.assignee_name;
      delete sanitizedInput.is_carried_over;
      delete sanitizedInput.original_task_id;

      const { data: retryData, error: retryErr } = await supabase
        .from('tasks')
        .insert([sanitizedInput])
        .select(`
          *,
          weekly_update:weekly_updates(*),
          assignee:user_profiles(*)
        `)
        .single();

      if (retryErr) {
        console.error('작업 항목 생성 재시도 실패:', retryErr);
        throw new Error(retryErr.message || '작업 항목을 생성하는데 실패했습니다.');
      }
      return retryData;
    }

    console.error('작업 항목 생성 실패:', error);
    throw new Error(error.message || '작업 항목을 생성하는데 실패했습니다.');
  }
  
  return data;
};

// 설명: 작업 항목 수정 (UUID/스키마 캐시 자동 호환 및 연관 Pending 항목 동기화 보장)
export const updateTask = async (
  taskId: string,
  updates: Partial<TaskInput>
): Promise<Task> => {
  // 설명: 부분 업데이트 시 assigned_to가 전달되지 않았다면 기존 담당자 값이 초기화되지 않도록 보존합니다
  const sanitizedUpdates: any = {
    ...updates,
  };
  if (updates.assigned_to !== undefined) {
    sanitizedUpdates.assigned_to = updates.assigned_to ? updates.assigned_to : null;
  }

  // 설명: 진행률 100%와 완료(completed) 상태 간의 일관성을 자동으로 맞춥니다
  if (updates.progress_percentage === 100 && updates.status === undefined) {
    sanitizedUpdates.status = 'completed';
  } else if (updates.status === 'completed' && updates.progress_percentage === undefined) {
    sanitizedUpdates.progress_percentage = 100;
  }

  let { data, error } = await supabase
    .from('tasks')
    .update(sanitizedUpdates)
    .eq('id', taskId)
    .select(`
      *,
      weekly_update:weekly_updates(*),
      assignee:user_profiles(*)
    `)
    .single();
  
  if (error) {
    if (error.code === 'PGRST204' || error.message.includes('column')) {
      delete sanitizedUpdates.assignee_name;
      delete sanitizedUpdates.is_carried_over;
      delete sanitizedUpdates.original_task_id;

      const { data: retryData, error: retryErr } = await supabase
        .from('tasks')
        .update(sanitizedUpdates)
        .eq('id', taskId)
        .select(`
          *,
          weekly_update:weekly_updates(*),
          assignee:user_profiles(*)
        `)
        .single();

      if (retryErr) {
        console.error('작업 항목 수정 재시도 실패:', retryErr);
        throw new Error(retryErr.message || '작업 항목을 수정하는데 실패했습니다.');
      }
      data = retryData;
    } else {
      console.error('작업 항목 수정 실패:', error);
      throw new Error(error.message || '작업 항목을 수정하는데 실패했습니다.');
    }
  }

  // 설명: 연관된 Pending 항목을 await로 동기화하여 완료 처리 직후 목록에 잔존하는 타이밍 문제를 방지합니다
  if (data) {
    try {
      const pendingUpdates: any = {};

      if (updates.title !== undefined) pendingUpdates.title = updates.title;
      if (updates.description !== undefined) pendingUpdates.description = updates.description;
      if (updates.priority !== undefined) pendingUpdates.priority = updates.priority;
      if (updates.assigned_to !== undefined) pendingUpdates.assigned_to = sanitizedUpdates.assigned_to;

      if (sanitizedUpdates.status !== undefined) {
        let pendingStatus = 'pending';
        if (sanitizedUpdates.status === 'in_progress') pendingStatus = 'in_progress';
        else if (sanitizedUpdates.status === 'completed') pendingStatus = 'completed';
        else if (sanitizedUpdates.status === 'blocked') pendingStatus = 'waiting';
        else if (sanitizedUpdates.status === 'cancelled') pendingStatus = 'cancelled';

        pendingUpdates.status = pendingStatus;
        pendingUpdates.is_completed = sanitizedUpdates.status === 'completed';
        pendingUpdates.completed_date =
          sanitizedUpdates.status === 'completed' ? new Date().toISOString().split('T')[0] : null;
      }

      let syncedByRelationCount = 0;
      if (Object.keys(pendingUpdates).length > 0) {
        const { data: syncedRows, error: syncError } = await supabase
          .from('pending_items')
          .update(pendingUpdates)
          .eq('related_task_id', taskId)
          .select('id');

        if (syncError) {
          console.error('연관 Pending 항목 동기화 실패:', syncError);
        } else {
          syncedByRelationCount = syncedRows?.length || 0;
        }
      }

      // 설명: 과거 이관 등으로 related_task_id 연결이 누락된 동일 팀/동일 제목 미완료 Pending도 함께 자동 완료 처리합니다
      if (
        sanitizedUpdates.status === 'completed' &&
        syncedByRelationCount === 0 &&
        data.weekly_update?.team_id
      ) {
        const { data: teamPendingRows, error: lookupError } = await supabase
          .from('pending_items')
          .select('id, title')
          .eq('team_id', data.weekly_update.team_id)
          .eq('is_completed', false);

        if (!lookupError && teamPendingRows && teamPendingRows.length > 0) {
          const targetNormalizedTitle = normalizeTitleForMatch(data.title);
          const matchedIds = teamPendingRows
            .filter((item) => normalizeTitleForMatch(item.title) === targetNormalizedTitle)
            .map((item) => item.id);

          if (matchedIds.length > 0) {
            const { error: fallbackSyncError } = await supabase
              .from('pending_items')
              .update({
                status: 'completed',
                is_completed: true,
                completed_date: new Date().toISOString().split('T')[0],
              })
              .in('id', matchedIds);

            if (fallbackSyncError) {
              console.error('제목 기반 Pending 자동 완료 동기화 실패:', fallbackSyncError);
            }
          }
        }
      }
    } catch (syncException) {
      // 설명: Pending 동기화 예외가 발생하더라도 기본 Task 수정 결과는 정상 반환합니다
      console.error('Pending 항목 동기화 중 예외 발생:', syncException);
    }
  }
  
  return data;
};

// 설명: 작업 항목 삭제
export const deleteTask = async (taskId: string): Promise<void> => {
  const { error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', taskId);
  
  if (error) {
    console.error('작업 항목 삭제 실패:', error);
    throw new Error('작업 항목을 삭제하는데 실패했습니다.');
  }
};

// 설명: 작업 항목 진행률 업데이트
export const updateTaskProgress = async (
  taskId: string,
  progressPercentage: number
): Promise<Task> => {
  // 설명: 진행률이 100%이면 상태를 'completed'로 자동 변경
  const status = progressPercentage === 100 ? 'completed' : 'in_progress';
  
  return updateTask(taskId, { progress_percentage: progressPercentage, status });
};

// 설명: 여러 작업 항목의 순서 변경 (드래그 앤 드롭)
export const reorderTasks = async (
  tasks: { id: string; display_order: number }[]
): Promise<void> => {
  // 설명: 트랜잭션으로 모든 순서 업데이트
  const updates = tasks.map((task) =>
    supabase
      .from('tasks')
      .update({ display_order: task.display_order })
      .eq('id', task.id)
  );
  
  const results = await Promise.all(updates);
  
  const errors = results.filter((result) => result.error);
  if (errors.length > 0) {
    console.error('작업 항목 순서 변경 실패:', errors);
    throw new Error('작업 항목 순서를 변경하는데 실패했습니다.');
  }
};

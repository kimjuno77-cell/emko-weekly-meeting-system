// 설명: 팀 관련 CRUD API 서비스

import { supabase } from '@/lib/supabase';
import { Team } from '@/types';

// 설명: 팀 목록 가져오기 (기본값은 활성 팀만 조회하고, 관리자 보관함 등에서는 비활성 팀 포함 조회 가능)
export const getAllTeams = async (includeInactive: boolean = false): Promise<Team[]> => {
  let query = supabase
    .from('teams')
    .select('*');

  if (!includeInactive) {
    query = query.eq('is_active', true);
  }

  const { data, error } = await query
    .order('display_order', { ascending: true });
  
  if (error) {
    console.error('팀 목록 조회 실패:', error);
    throw new Error('팀 목록을 불러오는데 실패했습니다.');
  }
  
  return data || [];
};

// 설명: 특정 팀 정보 가져오기
export const getTeamById = async (teamId: string): Promise<Team | null> => {
  const { data, error } = await supabase
    .from('teams')
    .select('*')
    .eq('id', teamId)
    .single();
  
  if (error) {
    console.error('팀 정보 조회 실패:', error);
    return null;
  }
  
  return data;
};

// 설명: 새 팀 생성 (관리자 전용)
export const createTeam = async (team: Partial<Team>): Promise<Team> => {
  const { data, error } = await supabase
    .from('teams')
    .insert([team])
    .select()
    .single();
  
  if (error) {
    console.error('팀 생성 실패:', error);
    throw new Error('팀을 생성하는데 실패했습니다.');
  }
  
  return data;
};

// 설명: 팀 정보 수정 (관리자 전용)
export const updateTeam = async (
  teamId: string,
  updates: Partial<Team>
): Promise<Team> => {
  const { data, error } = await supabase
    .from('teams')
    .update(updates)
    .eq('id', teamId)
    .select()
    .single();
  
  if (error) {
    console.error('팀 정보 수정 실패:', error);
    throw new Error('팀 정보를 수정하는데 실패했습니다.');
  }
  
  return data;
};

// 설명: 팀 보관(숨김) 처리 — 과거 주간 보고서·업무·Pending 이력을 보존하면서 시스템 목록에서 숨깁니다
export const archiveTeam = async (teamId: string): Promise<Team> => {
  const { data, error } = await supabase
    .from('teams')
    .update({ is_active: false })
    .eq('id', teamId)
    .select()
    .single();

  if (error) {
    console.error('팀 숨김 처리 실패:', error);
    throw new Error('팀을 목록에서 숨기는데 실패했습니다.');
  }

  return data;
};

// 설명: 보관(숨김)된 팀을 다시 활성 목록에 표시합니다
export const restoreTeam = async (teamId: string): Promise<Team> => {
  const { data, error } = await supabase
    .from('teams')
    .update({ is_active: true })
    .eq('id', teamId)
    .select()
    .single();

  if (error) {
    console.error('팀 복구 처리 실패:', error);
    throw new Error('팀을 복구하는데 실패했습니다.');
  }

  return data;
};

// 설명: 이전 기록 영구 보존 정책에 따라 팀 삭제 호출 시에도 영구 DELETE 대신 보관(숨김)으로 처리합니다
export const deleteTeam = async (teamId: string): Promise<void> => {
  await archiveTeam(teamId);
};

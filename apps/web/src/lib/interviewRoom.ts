import type {
  CodeSubmissionInput,
  InterviewRunInput,
  InterviewRunView,
  InterviewSubmitResult,
  RepoFileView,
  RepoTreeView,
  SessionCreateInput,
  SessionView,
} from '@thegrave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export const roomApi = {
  create: (json: SessionCreateInput | { analysisId: string; durationMin?: number }) =>
    api<{ id: string; analysisId: string }>('/interviews/sessions', { method: 'POST', json }),
  get: (id: string) => api<SessionView>(`/interviews/sessions/${id}`),
  tree: (id: string) => api<RepoTreeView>(`/interviews/sessions/${id}/tree`),
  file: (id: string, path: string) =>
    api<RepoFileView>(`/interviews/sessions/${id}/file?path=${encodeURIComponent(path)}`),
  end: (id: string, reason: 'user' | 'time' = 'user') =>
    api<void>(`/interviews/sessions/${id}/end`, { method: 'POST', json: { reason } }),
};

/** The coding half of the DSA interview. A run answers with output only, a submit with an acknowledgement only. */
export const dsaApi = {
  run: (id: string, json: InterviewRunInput) =>
    api<{ id: string }>(`/interviews/sessions/${id}/run`, { method: 'POST', json }),
  runResult: (id: string, runId: string) =>
    api<InterviewRunView>(`/interviews/sessions/${id}/runs/${runId}`),
  submit: (id: string, json: CodeSubmissionInput) =>
    api<InterviewSubmitResult>(`/interviews/sessions/${id}/submit`, { method: 'POST', json }),
};

const POLL_MS = 1500;
/** A live DSA round re-reads the session so the problem, the editor and line marks appear soon after the AI acts. */
const DSA_LIVE_POLL_MS = 2500;

/** One session; polls while its analysis is still running (PREPARING) or a debrief is being written. */
export function useSession(id: string) {
  return useQuery({
    queryKey: ['interview-session', id],
    queryFn: () => roomApi.get(id),
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
    refetchInterval: (q) =>
      q.state.data?.status === 'PREPARING' || q.state.data?.status === 'DEBRIEFING'
        ? POLL_MS
        : q.state.data?.kind === 'DSA' && q.state.data.status === 'LIVE'
          ? DSA_LIVE_POLL_MS
          : false,
  });
}

export function useCreateSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: roomApi.create,
    onSettled: () => qc.invalidateQueries({ queryKey: ['interviews'] }),
  });
}

export function useEndSession(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: 'user' | 'time' = 'user') => roomApi.end(id, reason),
    onSettled: () => qc.invalidateQueries({ queryKey: ['interview-session', id] }),
  });
}

/** The readable files of the pinned commit, for the sidebar tree. */
export function useSessionTree(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['interview-session', id, 'tree'],
    queryFn: () => roomApi.tree(id),
    enabled,
    staleTime: Infinity,
  });
}

/** One file of the pinned commit; it never changes, so it is fetched once. */
export function useRepoFile(id: string, path: string | null) {
  return useQuery({
    queryKey: ['interview-session', id, 'file', path],
    queryFn: () => roomApi.file(id, path!),
    enabled: path !== null,
    staleTime: Infinity,
    retry: false,
  });
}

import { create } from 'zustand';
import {
  initialRoomState,
  roomReducer,
  type RoomAction,
  type RoomState,
} from './interviewRoomReducer';

interface RoomStore extends RoomState {
  dispatch: (a: RoomAction) => void;
  /** What the candidate is looking at, for the next turn. Kept out of React state: it changes on every scroll. */
  viewing: { path: string; startLine: number; endLine: number } | null;
  setViewing: (v: RoomStore['viewing']) => void;
}

export const useInterviewRoom = create<RoomStore>((set) => ({
  ...initialRoomState,
  viewing: null,
  dispatch: (a) => set((s) => roomReducer(s, a)),
  setViewing: (viewing) => set({ viewing }),
}));

// Remote access gate (#1639, FR-341): whether this Session's omp reports an RPC collab host surface.
// Kept out of ipc.ts, which is at its file-size cap.

export {};

// Module augmentation: the `sessions.list()` row and the `session:status` event gain the gate. Absent
// reads as closed, and omp reports no such surface today, so every Session is closed.
declare module './ipc' {
  interface SessionSummaryFields { collabHostAvailable?: boolean }
  interface SessionStatusEvent { collabHostAvailable?: boolean }
}

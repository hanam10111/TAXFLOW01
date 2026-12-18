export const Events = {
  TASK_CREATED: 'task.created',
  TASK_STATUS_CHANGED: 'task.status_changed',
  TASK_ASSIGNED: 'task.assigned',
  TASK_UPDATED: 'task.updated',
  TASK_OVERDUE: 'task.overdue',
  TASK_DEADLINE_APPROACHING: 'task.deadline_approaching',
  DOCUMENT_UPLOADED: 'document.uploaded',
  DOCS_COMPLETE: 'task.docs_complete',
} as const;

export interface TaskEventPayload {
  orgId: string;
  taskId: string;
  actorId?: string | null;
  from?: string;
  to?: string;
  daysLeft?: number;
}

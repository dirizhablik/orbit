export type TaskStatus = "todo" | "in_progress" | "blocked" | "done" | "cancelled"

export type Task = {
    id: string;
    title: string;
    status: TaskStatus;
    priority: 1 | 2 | 3 | 4 | 5;
    estimatedMinutes: number | null;
    spentMinutes: number;
    completedAt: Date | null;
    updatedAt: Date;
}
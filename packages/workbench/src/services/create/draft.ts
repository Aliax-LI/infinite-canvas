import type { CreateMode } from "@workbench/services/create/logs";
import type { ReferenceImage } from "@workbench/types/image";

export type PendingCreateDraft = {
    type: CreateMode;
    references: ReferenceImage[];
};

let pending: PendingCreateDraft | undefined;

export function stageCreateDraft(draft: PendingCreateDraft) {
    pending = draft;
}

export function takeCreateDraft() {
    const current = pending;
    pending = undefined;
    return current;
}

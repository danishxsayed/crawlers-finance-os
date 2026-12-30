"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/context";
import { formValues, toActionState, type ActionState } from "@/lib/actions/result";
import {
  activateProject, cancelProject, changeProjectStatus, createProject, createVariation, decideVariation, recogniseServiceMonths,
  updateDraftProject, updateProjectDetails,
} from "@/modules/projects/project.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";
import { earnHeldPaidAdvances } from "@/modules/projects/advance.service";
import { archiveProject } from "@/modules/projects/project.service";
import { parseCommissionInput, requestPayout, saveAgent, setProjectCommission } from "@/modules/commissions/commission.service";
import { checkUpload, removeDocument, uploadDocument } from "@/modules/documents/document.service";

/** Files picked on the project form, by what they are. Empty file inputs are skipped. */
const FORM_FILES = [["quotationFile", "QUOTATION"], ["agreementFile", "AGREEMENT"], ["ndaFile", "NDA"], ["otherFiles", "OTHER"]] as const;
function filesFrom(form: FormData) {
  return FORM_FILES.flatMap(([field, category]) =>
    form.getAll(field).filter((f): f is File => f instanceof File && f.size > 0).map((file) => ({ file, category })),
  );
}

const refresh = (id: string) => {
  revalidatePath(`/projects/${id}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
};

export async function saveProjectAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.manage");
  const values = formValues(form);
  let milestones: unknown[] = [];
  try {
    milestones = JSON.parse(values.milestonesJson || "[]");
  } catch {
    return { error: "Could not read the milestones", values };
  }
  const input = { ...values, milestones };
  let id: string;
  try {
    const commission = parseCommissionInput(values); // validate before saving anything
    const files = filesFrom(form);
    for (const f of files) await checkUpload("Project", f.file); // a bad file stops here, before the project is made
    id = values.id ? (await updateDraftProject(actor, values.id, input)).id : (await createProject(actor, input)).id;
    await setProjectCommission(actor, id, commission);
    for (const f of files) await uploadDocument(actor, "Project", id, f.file, undefined, { category: f.category });
  } catch (e) {
    return toActionState(e, values);
  }
  refresh(id);
  redirect(`/projects/${id}`);
}

export async function saveDetailsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.manage");
  const values = formValues(form);
  try {
    await updateProjectDetails(actor, values.id, values as never);
  } catch (e) {
    return toActionState(e, values);
  }
  refresh(values.id);
  redirect(`/projects/${values.id}`);
}

/** One entry point for the buttons on the project page. */
export async function projectCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.view");
  const v = formValues(form);
  const projectId = v.projectId;
  let message = "Saved";
  try {
    switch (v.command) {
      case "activate":
        await activateProject(actor, projectId);
        message = "Project approved and active";
        break;
      case "status":
        await changeProjectStatus(actor, projectId, v.to as "ACTIVE" | "ON_HOLD" | "COMPLETED");
        message = "Status updated";
        break;
      case "cancel": {
        const r = await cancelProject(actor, projectId, v.decision === "KEEP" ? "KEEP" : "REFUND", v.reason ?? "");
        message = r.keptAsFee.gt(0) ? `Cancelled. ₹${r.keptAsFee.toFixed(2)} advance kept as cancellation fee.` : "Project cancelled";
        break;
      }
      case "markComplete":
        await markMilestoneComplete(actor, v.milestoneId);
        message = "Marked complete — waiting for confirmation";
        break;
      case "confirm": {
        const d = v.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? new Date(v.date + "T00:00:00Z") : null;
        if (!d) return { error: "Pick the date the work was finished" };
        const entries = await confirmMilestone(actor, v.milestoneId, d);
        message = `Confirmed. Earned ₹${entries.reduce((a, e) => a + e.amount.toNumber(), 0).toLocaleString("en-IN")}.`;
        break;
      }
      case "addVariation":
        await createVariation(actor, projectId, { description: v.description ?? "", amount: v.amount ?? "" });
        message = "Variation sent for approval";
        break;
      case "decideVariation":
        await decideVariation(actor, v.variationId, v.decision === "approve");
        message = v.decision === "approve" ? "Variation approved" : "Variation rejected";
        break;
      case "recogniseMonths": {
        const drafts = await recogniseServiceMonths(actor, projectId);
        message = drafts.length ? `Recorded ${drafts.length} earned month${drafts.length === 1 ? "" : "s"}` : "Nothing new to record yet";
        break;
      }
      case "archive":
        await archiveProject(actor, projectId, v.archive === "1");
        message = v.archive === "1" ? "Project archived — find it under Projects → Archived" : "Project restored";
        break;
      case "earnAdvance": {
        const n = await earnHeldPaidAdvances(actor, projectId);
        message = n ? "Advance counted as earned" : "No paid advance waiting to be earned";
        break;
      }
      case "commission":
        await setProjectCommission(actor, projectId, parseCommissionInput(v));
        message = v.commissionEnabled === "1" ? "Commission saved" : "Commission removed";
        break;
      case "payout": {
        const r = await requestPayout(actor, projectId, v);
        message = r.paid ? "Agent paid — recorded as a project expense" : "Payout sent for approval";
        break;
      }
      default:
        return { error: "Unknown action" };
    }
  } catch (e) {
    return toActionState(e);
  }
  refresh(projectId);
  return { ok: true, message };
}

export async function agentCommand(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.manage");
  const v = formValues(form);
  try {
    await saveAgent(actor, v, v.agentId || undefined);
  } catch (e) {
    return toActionState(e, v);
  }
  revalidatePath("/agents");
  return { ok: true, message: v.agentId ? "Agent updated" : "Agent added" };
}

export async function uploadProjectDocumentsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.manage");
  const projectId = String(form.get("projectId") ?? "");
  const category = String(form.get("category") ?? "OTHER");
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { error: "Choose a file to upload" };
  try {
    for (const f of files) await checkUpload("Project", f); // all or nothing
    for (const f of files) await uploadDocument(actor, "Project", projectId, f, undefined, { category });
  } catch (e) {
    return toActionState(e, {});
  }
  refresh(projectId);
  return { ok: true, message: files.length === 1 ? "File uploaded" : `${files.length} files uploaded` };
}

export async function removeProjectDocumentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("project.manage");
  try {
    const doc = await removeDocument(actor, String(form.get("documentId") ?? ""));
    refresh(doc.relatedEntityId);
    return { ok: true, message: `${doc.fileName} removed` };
  } catch (e) {
    return toActionState(e, {});
  }
}

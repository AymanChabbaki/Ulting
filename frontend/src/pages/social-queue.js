// Presentation only: never turn a failed or unverified removal into a confirmed deletion.
export function queueResult(platform, result, fallbackStatus) {
  if (!result) return { status: fallbackStatus, tone: "neutral", summary: "" };
  const { status, deletion, verification } = result;
  const raw = [result.note, deletion?.note, verification?.note].filter(Boolean);
  if (status === "deleted" || deletion?.status === "deleted") return { status: "deleted", tone: "success", summary: "Deletion confirmed by the platform." };
  if (deletion?.status === "reported") return { status: "reported", tone: "neutral", summary: "Removal reported manually; not verified by the API." };
  if (deletion?.status === "deleting") return { status: "deleting", tone: "neutral", summary: "Deletion in progress." };
  if (platform === "instagram" && status === "submitted") return { status: "submitted", tone: "neutral", summary: "Remove directly on Instagram, then record removal.", details: deletion?.note ? raw : [] };
  if (status === "submitted" && platform === "youtube" && verification?.status === "available") return { status: "submitted", tone: "success", summary: "Video verified. Ready for deletion.", details: raw };
  if (status === "submitted" && platform === "youtube" && (verification?.status === "not_found" || deletion?.status === "not_found")) return { status: "not_found", tone: "warning", summary: "Video unavailable. Check YouTube Studio before recording removal.", details: raw };
  if (deletion?.status === "unconfirmed") return { status: "unconfirmed", tone: "warning", summary: "Deletion not confirmed. Check the platform before retrying.", details: raw };
  if (deletion?.status === "failed" || (status === "submitted" && verification?.status === "failed")) {
    const note = verification?.note || deletion?.note || "";
    let summary = "Deletion could not be completed. Check account access.";
    if (/could not verify|belongs to the approved channel/i.test(note)) summary = "Video ownership not verified. Check YouTube before deleting.";
    else if (/scope|authorization does not match|authorization expired/i.test(note)) summary = "Authorization needs attention. Verify the connected account.";
    else if (/still exists/i.test(note)) summary = "Video still exists. You can retry deletion.";
    return { status: "needs_action", tone: "warning", summary, details: raw };
  }
  if (status === "failed") {
    const summary = /HTTP 401|code 190|expired or invalid/i.test(result.note || "") ? "Account authorization expired or invalid." : "Publication failed. Check account access and media.";
    return { status, tone: "error", summary, details: raw };
  }
  if (status === "submitted") return { status, tone: "success", summary: "Upload accepted by the platform.", details: [] };
  if (status === "unconfirmed" || status === "needs_action") return { status, tone: "warning", summary: "Check the official platform before retrying.", details: raw };
  return { status, tone: "neutral", summary: "", details: [] };
}

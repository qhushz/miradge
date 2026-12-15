const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function pageSignature(page) {
  if (!page || typeof page !== "object") return "";
  const controls = Array.isArray(page.controls) ? page.controls.slice(0, 100).map((item) => [
    item.tag,item.id,item.name,item.type,item.placeholder,item.ariaLabel,item.label,
    item.value,item.text,item.disabled,item.checked,
  ]) : [];
  const links = Array.isArray(page.links) ? page.links.slice(0, 40).map((item) => [item.text,item.href,item.visible]) : [];
  return JSON.stringify({
    url:page.url,title:page.title,text:String(page.text || "").slice(0, 1800),
    controls,links,loading:(page.loadingIndicators || []).length,
    scrollY:page.scrollY,
  });
}

/**
 * Wait for a browser interaction to produce an observable page state.
 * The minimum observation window gives delayed SPA/autocomplete updates time
 * to appear; repeated identical snapshots end the wait early once settled.
 */
export async function waitForPageChange(inspect, before, actionName = "") {
  const startedAt = Date.now();
  const minimumMs = ["type","fill_form","press"].includes(actionName) ? 650 : 250;
  const timeoutMs = ["type","fill_form","press"].includes(actionName) ? 3500 : 2500;
  const beforeSignature = pageSignature(before);
  let latest = before;
  let latestSignature = beforeSignature;
  let changed = false;
  let stableSamples = 0;
  let lastError = null;

  while (Date.now() - startedAt < timeoutMs) {
    await sleep(120);
    try {
      const candidate = await inspect();
      if (!candidate || typeof candidate !== "object") continue;
      const signature = pageSignature(candidate);
      const isChanged = signature !== beforeSignature;
      if (signature === latestSignature) stableSamples += 1;
      else stableSamples = 0;
      latest = candidate;
      latestSignature = signature;
      changed = changed || isChanged;

      const elapsed = Date.now() - startedAt;
      const noLongerBusy = !Array.isArray(candidate.loadingIndicators) || candidate.loadingIndicators.length === 0;
      if (elapsed >= minimumMs && stableSamples >= 1 && (changed || noLongerBusy)) return latest;
    } catch (error) {
      lastError = error;
      // Navigation can temporarily invalidate the document execution context.
    }
  }

  if (latest && typeof latest === "object") return latest;
  if (lastError) throw lastError;
  return await inspect();
}

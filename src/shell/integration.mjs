/**
 * App-wide background-task status shown as the integration progress bar.
 * Tokens let the launcher scan and metadata enrichment overlap without one hiding the other.
 */
const tasks = new Map();
const listeners = new Set();

function snapshot() {
  const list = [...tasks.entries()].map(([id, task]) => ({ id, label: "", detail: "", done: 0, total: 0, ...task }));
  const primary =
    list.find(task => task.total > 0) ||
    list[list.length - 1] ||
    null;
  return { active: list.length > 0, tasks: list, primary };
}

function notify() {
  const state = snapshot();
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      // a broken subscriber must not stop the task tracker
    }
  }
}

export function integrationStart(id, patch = {}) {
  tasks.set(id, { label: "", detail: "", done: 0, total: 0, ...patch });
  notify();
}

export function integrationUpdate(id, patch = {}) {
  const current = tasks.get(id) || { label: "", detail: "", done: 0, total: 0 };
  tasks.set(id, { ...current, ...patch });
  notify();
}

export function integrationEnd(id) {
  if (tasks.delete(id)) notify();
}

export function subscribeIntegration(listener, { emitInitial = true } = {}) {
  listeners.add(listener);
  if (emitInitial) listener(snapshot());
  return () => listeners.delete(listener);
}

export function integrationSnapshot() {
  return snapshot();
}

let activitySeq = 0;

/**
 * Foreground action indicator. Starts the visible task only after `delay` ms, so instant
 * actions never flash the bar; any operation that takes long enough shows up in the same
 * app-wide progress panel as background scans. `update` shows it immediately if called early.
 */
export function beginActivity(id, label, { detail = "", delay = 350, total = 0 } = {}) {
  const taskId = id || `activity-${++activitySeq}`;
  let started = false;
  let ended = false;
  const show = (patch = {}) => {
    if (ended) return;
    integrationStart(taskId, { label, detail, total, ...patch });
    started = true;
  };
  const timer = setTimeout(() => {
    if (!ended && !started) show();
  }, Math.max(0, Number(delay) || 0));
  return {
    id: taskId,
    update(patch = {}) {
      if (ended) return;
      if (!started) show(patch);
      else integrationUpdate(taskId, patch);
    },
    end() {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (started) integrationEnd(taskId);
    },
  };
}

export async function withActivity(id, label, fn, options = {}) {
  const task = beginActivity(id, label, options);
  try {
    return await fn(task);
  } finally {
    task.end();
  }
}

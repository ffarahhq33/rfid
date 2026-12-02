const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

export async function loadStation2Queue() {
  const response = await fetch(
    `${API_BASE}/api/station2/queue`,
    { cache: "no-store" }
  );

  if (!response.ok) {
    throw new Error(`Queue API HTTP ${response.status}`);
  }

  const data = await response.json();

  if (!data.success || !data.queue) {
    throw new Error("Invalid Station 2 queue response");
  }

  return data.queue;
}

export async function downloadReportCSV(
  report,
  filters = {}
) {
  const params = new URLSearchParams({
    ...filters,
    format: "csv"
  });

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(), 60000
  );

  try {
    const response = await fetch(
      `/api/station2/reports/${report}?${params}`,
      {
        cache: "no-store",
        signal: controller.signal
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(
        () => null
      );

      throw new Error(
        error?.message ||
        `Export failed (HTTP ${response.status})`
      );
    }

    const contentType =
      response.headers.get("content-type") || "";

    if (!contentType.includes("text/csv")) {
      throw new Error("Invalid CSV response");
    }

    const blob = await response.blob();

    const disposition =
      response.headers.get("content-disposition") || "";

    const match = disposition.match(
      /filename="([^"]+)"/
    );

    const filename =
      match?.[1] || `rollflow-${report}.csv`;

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);

    link.click();
    link.remove();

    setTimeout(
      () => URL.revokeObjectURL(url),
      1000
    );

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("CSV export timed out");
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

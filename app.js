
async function loadBatches() {
  const batchSelectIds = [
    "studentBatch",
    "attendanceBatch",
    "examBatch",
    "importBatch",
    "assignmentBatch",
    "resourceBatch",
    "historyBatch",
    "exportBatchSelect"
  ];

  batchSelectIds.forEach(id => {
    const el = $(id);
    if (el) {
      el.innerHTML =
        '<option value="">Loading batches...</option>';
    }
  });

  try {
    const { data, error } = await sb
      .from("batches")
      .select("id, name, academic_year")
      .order("name", { ascending: true });

    if (error) throw error;

    if (!data || data.length === 0) {
      batchSelectIds.forEach(id => {
        const el = $(id);
        if (el) {
          el.innerHTML =
            '<option value="">No batches found</option>';
        }
      });
      return;
    }

    const options = data.map(batch =>
      `<option value="${safe(batch.id)}">${safe(batch.name)}${batch.academic_year ? " (" + safe(batch.academic_year) + ")" : ""}</option>`
    ).join("");

    batchSelectIds.forEach(id => {
      const el = $(id);
      if (el) {
        el.innerHTML =
          '<option value="">Select Batch</option>' + options;
      }
    });

    console.log("Batches loaded successfully:", data);

  } catch (error) {
    console.error("Unable to load batches:", error);

    batchSelectIds.forEach(id => {
      const el = $(id);
      if (el) {
        el.innerHTML =
          '<option value="">Failed to load batches</option>';
      }
    });

    toast("Unable to load batches: " + error.message);
  }
}

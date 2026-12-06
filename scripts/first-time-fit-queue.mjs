/** Keep the input compact. Reviewers resolve wording and evidence by concept and version in the same snapshot. */
export function pendingFitRows(industry, process, suggestions, isReviewed) {
  return suggestions.filter((item) => item.source === "library" && !isReviewed(item.id)).map((item) => ({
    industry: industry.id,
    industryName: industry.label,
    process: process.code,
    processName: process.name,
    concept: item.id,
    libraryVersion: item.libraryVersion ?? null,
  }));
}

export function sortAssessmentItems(items, storedItems = items) {
  const positions = new Map(storedItems.map((item, index) => [item.assessment_id, index]));
  return items.sort(
    (a, b) =>
      a.order - b.order ||
      (positions.get(b.assessment_id) ?? positions.size) -
        (positions.get(a.assessment_id) ?? positions.size),
  );
}

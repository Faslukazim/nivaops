export async function allRows(query) {
  const rows = [];
  for (;;) {
    const {data,error} = await query.range(rows.length, rows.length + 199);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 200) return rows;
  }
}

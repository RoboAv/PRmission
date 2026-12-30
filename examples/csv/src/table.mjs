export function tablePage(rows, page, pageSize = 20) {
  const sorted = rows.filter(row => !row.hidden).sort((a,b) => a.rank - b.rank)
  const offset = (page - 1) * pageSize
  return {
    rows,
    visibleRows: sorted.slice(offset, offset + pageSize),
    columns: ['id','title','group','note'],
    visibleColumns: ['id','title','group'],
    page, pageSize,
  }
}

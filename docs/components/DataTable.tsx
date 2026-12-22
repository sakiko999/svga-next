import type { ReactNode } from 'react'
import './demo.css'

export interface TableColumn<T> {
  key: string
  label: string
  align?: 'left' | 'right' | 'center'
  sticky?: boolean
  render: (row: T) => ReactNode
}

export interface DataTableProps<T> {
  columns: readonly TableColumn<T>[]
  rows: readonly T[]
  rowKey: (row: T, index: number) => string | number
  title?: string
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  title,
}: DataTableProps<T>) {
  if (rows.length === 0) return null

  return (
    <div className="svga-table-card">
      {title && <div className="svga-table-title">{title}</div>}
      <div className="svga-table-wrap">
        <table className="svga-table">
          <thead>
            <tr>
              {columns.map((col, idx) => {
                const align = col.align ?? (idx === 0 ? 'left' : 'right')
                return (
                  <th
                    key={col.key}
                    className={col.sticky ? 'svga-table-sticky' : undefined}
                    style={{ textAlign: align }}
                  >
                    {col.label}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowKey(row, rowIndex)}>
                {columns.map((col, idx) => {
                  const align = col.align ?? (idx === 0 ? 'left' : 'right')
                  return (
                    <td
                      key={col.key}
                      className={col.sticky ? 'svga-table-sticky' : undefined}
                      style={{ textAlign: align }}
                    >
                      {col.render(row)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

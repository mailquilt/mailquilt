import { Table as KumoTable } from "@cloudflare/kumo";

const MAILQUILT_TABLE_HEADER_CLASSES =
  "[&_th]:border-kumo-hairline [&_th]:bg-kumo-elevated [&_th]:text-sm [&_th]:font-medium [&_th]:text-kumo-subtle";

const TableRoot = ({
  className,
  ...props
}: React.ComponentProps<typeof KumoTable>) => (
  <KumoTable
    {...props}
    className={
      className === undefined
        ? MAILQUILT_TABLE_HEADER_CLASSES
        : `${MAILQUILT_TABLE_HEADER_CLASSES} ${className}`
    }
  />
);

/**
 * Mailquilt Table wrapper enforcing the settled `var(--text-sm)` (13px)
 * medium `text-kumo-subtle` header styling on `bg-kumo-elevated` by
 * construction.
 */
export const Table = Object.assign(TableRoot, {
  Body: KumoTable.Body,
  Cell: KumoTable.Cell,
  CheckCell: KumoTable.CheckCell,
  CheckHead: KumoTable.CheckHead,
  Footer: KumoTable.Footer,
  Head: KumoTable.Head,
  Header: KumoTable.Header,
  ResizeHandle: KumoTable.ResizeHandle,
  Row: KumoTable.Row,
});

import {
  Boxes, Calculator, ChartColumn, ClipboardList, FileSpreadsheet, ListChecks, Package, Ship, Store, Table, Truck, Warehouse,
  type LucideIcon,
} from "lucide-react";

/** Icons a `agents/lxe.yaml` may name. An unknown or missing name gets the default. */
const ICONS: Record<string, LucideIcon> = {
  boxes: Boxes,
  calculator: Calculator,
  chart: ChartColumn,
  "file-spreadsheet": FileSpreadsheet,
  "list-checks": ListChecks,
  package: Package,
  ship: Ship,
  store: Store,
  table: Table,
  truck: Truck,
  warehouse: Warehouse,
};

export const skillTaskIcon = (name: string | undefined): LucideIcon => (name && ICONS[name]) || ClipboardList;

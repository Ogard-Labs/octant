import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  canvasTableRowCells,
  type CanvasTableBlock,
  type CanvasSpreadsheetBlock,
  type CanvasSpreadsheetSheet,
  type CanvasScalar,
} from "@octant/contracts";
import { spreadsheetCellDisplayValue, isFormulaCell } from "@octant/domain";
import { formatCanvasNumber } from "@octant/domain/canvas-number-format";
import { spreadsheetCellFormatAt } from "@octant/domain/canvas-spreadsheet-sheet-tools";
import { space, typography, useTheme } from "../../design-system";
import { spokenLocale, t } from "../language/translate";
import { ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { CanvasFullScreen } from "./CanvasFullScreen";
import { useCanvasSelection } from "./canvasReadingPlace";

const PAGE_SIZE = 25;
const INLINE_ROWS = 4;
const NUMBER_WIDTH = 44;

interface Grid {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly string[];
  readonly count: number;
  readonly row: (index: number) => readonly string[];
}

interface MeasuredGrid extends Grid {
  readonly widths: readonly number[];
}

/** Measure once from the same leading rows on every page. Short columns fit side by side
 * on a phone, while longer values wrap without changing the column alignment. */
function measureGrid(grid: Grid): MeasuredGrid {
  const preview = Array.from({ length: Math.min(grid.count, INLINE_ROWS) }, (_, index) =>
    grid.row(index),
  );
  const widths = grid.columns.map((name, col) => {
    const longest = Math.max(name.length, ...preview.map((row) => row[col]?.length ?? 0));
    return Math.max(78, Math.min(190, 22 + longest * 8));
  });
  return { ...grid, widths };
}

function cellText(value: CanvasScalar) {
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? t("Yes") : t("No");
  return String(value);
}

/** No formula engine, HTML or links. An uncached expression is shown as literal text. */
export function savedSheetRow(sheet: CanvasSpreadsheetSheet, index: number): string[] {
  const row = sheet.rows[index];
  return sheet.columns.map((column, col) => {
    const raw = row?.cells[col];
    if (
      raw !== undefined &&
      isFormulaCell(raw) &&
      raw.cached === undefined &&
      raw.error === undefined
    )
      return raw.formula;
    const value = spreadsheetCellDisplayValue(raw);
    if (typeof value !== "number") return cellText(value);
    const override = spreadsheetCellFormatAt(sheet, index, col);
    const format =
      override?.format ??
      (column.type === "percent" || column.type === "currency" ? column.type : column.format);
    if (format === "currency") {
      return new Intl.NumberFormat(spokenLocale(), {
        style: "currency",
        currency: override?.currencyCode ?? column.currencyCode ?? "USD",
      }).format(value);
    }
    return format === undefined ? String(value) : formatCanvasNumber(value, format, spokenLocale());
  });
}

export function CanvasTable({ block }: { readonly block: CanvasTableBlock }) {
  const title = t`Table (${String(block.rows.length)} rows)`;
  return (
    <CanvasDataTable
      id={block.blockId}
      title={title}
      columns={block.columns.map((column) => column.label)}
      count={block.rows.length}
      row={(index) => {
        const row = block.rows[index];
        if (row === undefined) return [];
        return canvasTableRowCells(row).map((value, col) => {
          const format = block.columns[col]?.format;
          return typeof value === "number" && format !== undefined
            ? formatCanvasNumber(value, format, spokenLocale())
            : cellText(value);
        });
      }}
    />
  );
}

export function CanvasSheet({ block }: { readonly block: CanvasSpreadsheetBlock }) {
  const { colors } = useTheme();
  const [sheetId, select] = useCanvasSelection(`sheet:${block.blockId}`, block.sheets[0].sheetId);
  const sheet = block.sheets.find((tab) => tab.sheetId === sheetId) ?? block.sheets[0];
  return (
    <View style={styles.sheet}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textStrong }]}>
        {block.title}
      </Text>
      <Text style={[styles.caption, { color: colors.textSecondary }]}>
        {t("Read only · Saved values. Formulas without a result appear as text.")}
      </Text>
      {block.sheets.length > 1 ? (
        <ScrollView horizontal contentContainerStyle={styles.tabs}>
          {block.sheets.map((tab) => (
            <ToolButton
              key={tab.sheetId}
              label={tab.name}
              tonal={tab === sheet}
              disabled={tab === sheet}
              onPress={() => select(tab.sheetId)}
              testID={`mobile-canvas-sheet-${tab.sheetId}`}
            />
          ))}
        </ScrollView>
      ) : null}
      <CanvasDataTable
        key={sheet.sheetId}
        id={JSON.stringify([block.blockId, sheet.sheetId])}
        title={sheet.name}
        columns={sheet.columns.map((column) => column.label)}
        count={sheet.rows.length}
        row={(index) => savedSheetRow(sheet, index)}
      />
    </View>
  );
}

/** The same renderer is used for table blocks, stored worksheet values and chart readings. */
export function CanvasDataTable(props: Grid & { readonly dataOnly?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const grid = measureGrid(props);
  const label = props.dataOnly ? t("View data") : t("Open table");
  const testID = `mobile-canvas-table-open-${props.id}`;
  return (
    <>
      {props.dataOnly ? (
        <View style={styles.data}>
          <ToolButton label={label} testID={testID} onPress={() => setOpen(true)} />
        </View>
      ) : (
        <ListSection
          title={props.title}
          {...(props.count > 0 ? { action: { label, onPress: () => setOpen(true), testID } } : {})}
        >
          <ScrollView horizontal contentContainerStyle={styles.stretch}>
            <View style={styles.stretch}>
              <TableRow grid={grid} />
              {Array.from({ length: Math.min(props.count, INLINE_ROWS) }, (_, index) => (
                <TableRow key={index} grid={grid} index={index} />
              ))}
            </View>
          </ScrollView>
          {props.count > INLINE_ROWS || props.count === 0 ? (
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              {props.count === 0 ? t("No rows") : t`Showing ${INLINE_ROWS} of ${props.count} rows`}
            </Text>
          ) : null}
        </ListSection>
      )}
      {open ? <FullTable {...grid} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A page bounds native view count even for a wide workbook. One horizontal scroller keeps
 * the sticky column labels aligned with cells while the reader moves in either direction. */
function FullTable(grid: MeasuredGrid & { readonly onClose: () => void }) {
  const { colors } = useTheme();
  const [page, go] = useCanvasSelection(`table:${grid.id}`, "0");
  const pages = Math.ceil(grid.count / PAGE_SIZE);
  const current = Math.max(0, Math.min(Number(page), pages - 1));
  const start = current * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, grid.count);
  return (
    <CanvasFullScreen title={grid.title} onClose={grid.onClose}>
      {grid.count === 0 ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>{t("No rows")}</Text>
      ) : (
        <>
          <ScrollView horizontal contentContainerStyle={styles.x}>
            <ScrollView
              key={current}
              style={{
                width: NUMBER_WIDTH + grid.widths.reduce((sum, width) => sum + width, 0),
                flexGrow: 1,
              }}
              nestedScrollEnabled
              stickyHeaderIndices={[0]}
            >
              <TableRow grid={grid} />
              {Array.from({ length: end - start }, (_, index) => (
                <TableRow key={start + index} grid={grid} index={start + index} />
              ))}
            </ScrollView>
          </ScrollView>
          <View style={[styles.footer, { borderColor: colors.hairline }]}>
            {pages > 1 ? (
              <ToolButton
                label={t("Previous")}
                disabled={current === 0}
                onPress={() => go(String(current - 1))}
                testID="mobile-canvas-previous-page"
              />
            ) : null}
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.caption, { color: colors.textSecondary }]}
            >
              {start + 1 === end
                ? t`Row ${end} of ${grid.count}`
                : t`Rows ${start + 1}–${end} of ${grid.count}`}
            </Text>
            {pages > 1 ? (
              <ToolButton
                label={t("Next")}
                disabled={current >= pages - 1}
                onPress={() => go(String(current + 1))}
                testID="mobile-canvas-next-page"
              />
            ) : null}
          </View>
        </>
      )}
    </CanvasFullScreen>
  );
}

function TableRow({ grid, index }: { readonly grid: MeasuredGrid; readonly index?: number }) {
  const { colors } = useTheme();
  const cells = index === undefined ? grid.columns : grid.row(index);
  return (
    <View
      style={[
        styles.row,
        {
          borderColor: colors.hairline,
          backgroundColor:
            index === undefined
              ? colors.surfaceElevatedSolid
              : index % 2
                ? colors.surface
                : colors.canvas,
        },
      ]}
    >
      <Text style={[styles.counter, { color: colors.textSecondary }]}>
        {index === undefined ? "#" : index + 1}
      </Text>
      {grid.columns.map((column, col) => {
        const value = cells[col] ?? "—";
        return (
          <Text
            key={col}
            selectable
            accessibilityRole={index === undefined ? "header" : "text"}
            accessibilityLabel={
              index === undefined ? column : t`Row ${index + 1}, ${column}, ${value}`
            }
            style={[
              styles.cell,
              { width: grid.widths[col] },
              index === undefined
                ? { fontWeight: "600", color: colors.textStrong }
                : { color: colors.textPrimary },
            ]}
          >
            {value}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space.xs },
  title: { ...typography.rowLabel, fontWeight: "600" },
  caption: { ...typography.caption, fontVariant: ["tabular-nums"] },
  hint: { ...typography.caption, padding: space.sm },
  tabs: { gap: space.xs },
  data: { alignSelf: "flex-start", paddingHorizontal: space.sm },
  stretch: { flexGrow: 1 },
  x: { alignItems: "stretch", flexGrow: 1 },
  footer: {
    padding: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  row: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 36 },
  counter: {
    ...typography.caption,
    width: NUMBER_WIDTH,
    fontVariant: ["tabular-nums"],
    padding: space.sm,
    textAlign: "right",
  },
  cell: { ...typography.detail, flexGrow: 1, padding: space.sm, fontVariant: ["tabular-nums"] },
});

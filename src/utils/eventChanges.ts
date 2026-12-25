import type { EventChange } from '@/types/event'
import { SESSION_STATUS_LABEL } from '@/constants/eventMeta'

export function changeFieldLabel(change: EventChange) {
  const field = change.field_name?.trim();
  if (field === "演出日期" && change.action === "update") return "演出改期";
  if (field && change.action !== "remove") return `${field}变更`;
  switch (change.type) {
    case "time_change": return change.action === "create" ? "新增演出时间" : change.action === "remove" ? "取消日期" : "演出时间变更";
    case "venue_change": return "场馆变更";
    case "session_change": return change.action === "create" ? "新增场次" : change.action === "remove" ? "取消场次" : "场次调整";
    case "artist_change": return change.action === "create" ? "新增演出成员" : change.action === "remove" ? "移除演出成员" : "阵容调整";
    default: return "活动信息更新";
  }
}

function changeDisplayValue(value?: string, dateOnly = false) {
  return value?.trim()
    .replace(/(^|；)日期 (?=\d{4}-\d{2}-\d{2})/g, "$1")
    .replace(
      /(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/g,
      dateOnly ? "$1" : "$1 $2",
    ) ?? "";
}

function sameDayScheduleChange(before: string, after: string) {
  const [beforeDate, ...beforeTimes] = before.split(" · ");
  const [afterDate, ...afterTimes] = after.split(" · ");
  if (beforeDate !== afterDate || !/^\d{4}-\d{2}-\d{2}$/.test(beforeDate)) return "";
  if ([...beforeTimes, ...afterTimes].some((item) => !/^(开演|结束|入场) \d{1,2}:\d{2}$/.test(item))) return "";

  const changes = ["开演", "结束", "入场"].flatMap((label) => {
    const time = (items: string[]) => items.find((item) => item.startsWith(`${label} `))?.slice(label.length + 1);
    const oldTime = time(beforeTimes);
    const newTime = time(afterTimes);
    return oldTime === newTime ? [] : [`${label} ${oldTime || "待定"} → ${newTime || "待定"}`];
  });
  return changes.length ? `${beforeDate} · ${changes.join("；")}` : "";
}

export function changeDetails(change: EventChange) {
  const field = change.field_name?.trim() ?? "";
  const compactInfo = ["活动名称", "主办方", "举办方", "场次名", "场次名称", "售票状态", "场次状态"].includes(field);
  if (change.type === "info_change" && !compactInfo) return "";

  const dateOnly = field.endsWith("日期");
  let oldValue = changeDisplayValue(change.old_value, dateOnly);
  let newValue = changeDisplayValue(change.new_value, dateOnly);
  if (field === "售票状态" || field === "场次状态") {
    oldValue = SESSION_STATUS_LABEL[oldValue] ?? oldValue;
    newValue = SESSION_STATUS_LABEL[newValue] ?? newValue;
  }
  if (change.type === "time_change" && change.action === "remove") {
    const detail = change.detail?.trim() || change.summary?.trim() || "";
    const legacy = detail.match(/(?:取消了\s*|^)(?:日期\s*)?(\d.+?)\s*的演出(?:时间(?:已经|已)取消)?(?:[，。]|$)/)?.[1];
    const pending = newValue === "待定" || detail.startsWith("演出日期待定");
    return [oldValue || changeDisplayValue(legacy), pending ? "新日期待定" : ""].filter(Boolean).join(" · ");
  }
  if (oldValue && newValue && oldValue !== newValue) {
    if (change.type === "time_change") {
      const schedule = sameDayScheduleChange(oldValue, newValue);
      if (schedule) return schedule;
    }
    return `${oldValue} → ${newValue}`;
  }
  if (newValue) return newValue;
  if (oldValue) return change.action === "remove" ? oldValue : `原 ${oldValue}`;
  if (change.type === "time_change" || (change.type === "session_change" && change.action === "update")) {
    return changeDisplayValue(change.detail, dateOnly)
      .replace(/，请留意(?:后续安排|最新场次安排|最新安排)[。]?$/, "")
      .replace(/，该站还有 \d+ 场演出[。]?$/, "") ?? "";
  }
  return "";
}

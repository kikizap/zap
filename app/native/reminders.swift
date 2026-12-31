// Works with Apple's Reminders through EventKit, without touching the screen.
// Reads one job as JSON from standard input and answers with JSON: {"ok": ..., "items": [...]} or {"ok": false, "why": "..."}.
// why: permission, input, list, local, missing, failed.
import EventKit
import Foundation

struct Job: Decodable {
  let op: String
  let id, title, notes, list, query, due, from, to: String?
  let minutes: Int?
  let done, clearDue: Bool?
}
struct Item: Encodable { let id, title, notes, list: String; let due: String?; let done: Bool }
struct Answer: Encodable { var ok = true; var why: String?; var items: [Item] = []; var lists: [String] = [] }

func finish(_ answer: Answer) -> Never {
  let coder = JSONEncoder()
  coder.outputFormatting = [.withoutEscapingSlashes]
  FileHandle.standardOutput.write((try? coder.encode(answer)) ?? Data("{\"ok\":false,\"why\":\"failed\"}".utf8))
  exit(0)
}
func fail(_ why: String) -> Never { finish(Answer(ok: false, why: why)) }

/** 2026-12-31T09:00 in local time, or a day alone. */
func moment(_ words: String) -> DateComponents? {
  let parts = words.split(whereSeparator: { "-T:".contains($0) }).map { Int($0) }
  guard parts.count == 3 || parts.count == 5, !parts.contains(nil) else { return nil }
  var found = DateComponents(year: parts[0], month: parts[1], day: parts[2])
  if parts.count == 5 { found.hour = parts[3]; found.minute = parts[4] }
  let calendar = Calendar(identifier: .gregorian)
  found.calendar = calendar
  return found.isValidDate ? found : nil
}
func words(_ due: DateComponents?) -> String? {
  guard let due, let year = due.year, let month = due.month, let day = due.day else { return nil }
  let date = String(format: "%04d-%02d-%02d", year, month, day)
  return due.hour.map { date + String(format: "T%02d:%02d", $0, due.minute ?? 0) } ?? date
}

guard let job = try? JSONDecoder().decode(Job.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { fail("input") }
let store = EKEventStore(), wait = DispatchSemaphore(value: 0)
var allowed = false
if #available(macOS 14.0, *) { store.requestFullAccessToReminders { yes, _ in allowed = yes; wait.signal() } }
else { store.requestAccess(to: .reminder) { yes, _ in allowed = yes; wait.signal() } }
wait.wait()
guard allowed else { fail("permission") }

func item(_ r: EKReminder) -> Item { Item(id: r.calendarItemIdentifier, title: r.title ?? "", notes: r.notes ?? "", list: r.calendar?.title ?? "", due: words(r.dueDateComponents), done: r.isCompleted) }
func fetch(_ predicate: NSPredicate) -> [EKReminder] {
  var found: [EKReminder] = []
  store.fetchReminders(matching: predicate) { found = $0 ?? []; wait.signal() }
  wait.wait()
  return found
}
func list(_ name: String) -> EKCalendar? { store.calendars(for: .reminder).first { $0.title.localizedCaseInsensitiveCompare(name) == .orderedSame } }
/** The time shows in the list, and the alarm is what rings on every device. */
func set(_ r: EKReminder, _ due: DateComponents?) {
  r.dueDateComponents = due
  for alarm in r.alarms ?? [] { r.removeAlarm(alarm) }
  if let due, due.hour != nil, let date = due.date { r.addAlarm(EKAlarm(absoluteDate: date)) }
}
func keep(_ r: EKReminder) { do { try store.save(r, commit: true) } catch { fail("failed") } }

/** Lists kept on this Mac alone never reach a phone. */
func synced(_ list: EKCalendar) -> Bool { list.source?.sourceType == .calDAV || list.source?.sourceType == .exchange || list.source?.sourceType == .mobileMe }

/** Marks what Zap added as an alert, so that only those are ever cleared away. */
let mark = URL(string: "zap-alert://sent")!
switch job.op {
case "lists":
  finish(Answer(lists: store.calendars(for: .reminder).map { synced($0) ? $0.title : "\($0.title) (only on this Mac)" }))
case "find":
  if let name = job.list, list(name) == nil { fail("list") }
  let place = job.list.flatMap(list).map { [$0] }, from = job.from.flatMap(moment)?.date
  var until = job.to.flatMap(moment)
  if until != nil && until!.hour == nil { until!.hour = 23; until!.minute = 59 }
  let end = until?.date
  let query = (job.query ?? "").trimmingCharacters(in: .whitespaces)
  let found = fetch(store.predicateForReminders(in: place)).filter { r in
    guard r.isCompleted == (job.done ?? false) else { return false }
    if !query.isEmpty && !"\(r.title ?? "") \(r.notes ?? "")".localizedCaseInsensitiveContains(query) { return false }
    if from == nil && end == nil { return true }
    guard let due = r.dueDateComponents.flatMap({ parts -> Date? in var p = parts; p.calendar = p.calendar ?? Calendar(identifier: .gregorian); return p.date }) else { return false }
    return due >= from ?? .distantPast && due <= end ?? .distantFuture
  }
  let sorted = found.map(item).sorted { ($0.due ?? "9", $0.title) < ($1.due ?? "9", $1.title) }
  finish(Answer(items: Array(sorted.prefix(100))))
case "add":
  guard let title = job.title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { fail("input") }
  let r = EKReminder(eventStore: store)
  if let name = job.list { guard let place = list(name) else { fail("list") }; r.calendar = place } else { r.calendar = store.defaultCalendarForNewReminders() }
  guard r.calendar != nil else { fail("list") }
  r.title = title
  r.notes = job.notes
  if let words = job.due { guard let due = moment(words) else { fail("input") }; set(r, due) }
  keep(r)
  finish(Answer(items: [item(r)]))
case "alert":
  // For workflows: rings soon, in the list that also reaches the phone.
  guard let title = job.title, !title.isEmpty else { fail("input") }
  // The usual list if it is shared with the phone, otherwise the first one that is. iCloud comes before other accounts.
  let usual = store.defaultCalendarForNewReminders().flatMap { synced($0) ? $0 : nil }
  let others = store.calendars(for: .reminder).filter { synced($0) && $0.allowsContentModifications }
  guard let place = usual ?? others.first(where: { $0.source?.title == "iCloud" }) ?? others.first else { fail("local") }
  let old = Date().addingTimeInterval(-3 * 86_400)
  for r in fetch(store.predicateForReminders(in: [place])) where r.url == mark && (r.creationDate ?? Date()) < old { try? store.remove(r, commit: true) }
  let r = EKReminder(eventStore: store), at = Date().addingTimeInterval(Double(min(max(job.minutes ?? 2, 1), 1440)) * 60)
  r.calendar = place
  r.title = title
  r.notes = job.notes
  r.url = mark
  var due = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute], from: at)
  due.calendar = Calendar(identifier: .gregorian)
  set(r, due)
  keep(r)
  finish(Answer(items: [item(r)]))
case "change", "remove", "get":
  guard let id = job.id, let r = store.calendarItem(withIdentifier: id) as? EKReminder else { fail("missing") }
  let before = item(r)
  if job.op == "get" { finish(Answer(items: [before])) }
  if job.op == "remove" { do { try store.remove(r, commit: true) } catch { fail("failed") }; finish(Answer(items: [before])) }
  if let title = job.title { r.title = title }
  if let notes = job.notes { r.notes = notes }
  if let name = job.list { guard let place = list(name) else { fail("list") }; r.calendar = place }
  if job.clearDue == true { set(r, nil) } else if let words = job.due { guard let due = moment(words) else { fail("input") }; set(r, due) }
  if let done = job.done { r.isCompleted = done }
  keep(r)
  finish(Answer(items: [item(r)]))
default: fail("input")
}

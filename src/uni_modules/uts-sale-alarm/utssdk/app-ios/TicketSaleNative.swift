import Foundation
import UserNotifications
#if canImport(AlarmKit)
import AlarmKit
import SwiftUI

@available(iOS 26.0, *)
private struct TicketMetadata: AlarmMetadata {}
#endif

private struct SaleAlarm: Decodable {
    let key: String
    let at: Double
    let title: String
    let body: String
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
    var uuid: UUID? {
        guard let suffix = key.split(separator: "-").last, let value = UInt64(suffix) else { return nil }
        return UUID(uuidString: String(format: "B19A4E01-5A1E-4000-%04llX-%012llX", value >> 48, value & 0xFFFFFFFFFFFF))
    }
}

public class TicketSaleNative {
    // 原生授权弹窗可能长时间挂起，后续退订/登出必须排在本轮之后生效。
    private static var queue: [() -> Void] = []

    public static func replace(_ json: String, _ done: @escaping (String) -> Void) {
        guard let rows = try? JSONDecoder().decode([SaleAlarm].self, from: Data(json.utf8)) else {
            done("error")
            return
        }
        DispatchQueue.main.async {
            queue.append {
                sync(rows.filter { $0.date > Date() }) { status in
                    DispatchQueue.main.async {
                        queue.removeFirst()
                        done(status)
                        queue.first?()
                    }
                }
            }
            if queue.count == 1 { queue.first?() }
        }
    }

    private static func sync(_ rows: [SaleAlarm], _ done: @escaping (String) -> Void) {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *), Bundle.main.object(forInfoDictionaryKey: "NSAlarmKitUsageDescription") != nil {
            Task { @MainActor in
                let manager = AlarmManager.shared
                if !rows.isEmpty && manager.authorizationState == .notDetermined {
                    _ = try? await manager.requestAuthorization()
                }
                if manager.authorizationState == .authorized {
                    let desired = Set(rows.compactMap { $0.uuid })
                    let existing = (try? manager.alarms) ?? []
                    for alarm in existing where alarm.id.uuidString.hasPrefix("B19A4E01-5A1E-4000-") && !desired.contains(alarm.id) {
                        try? manager.cancel(id: alarm.id)
                    }
                    var fallback: [SaleAlarm] = []
                    for row in rows where row.date > Date() {
                        guard let id = row.uuid else { fallback.append(row); continue }
                        if existing.contains(where: { $0.id == id }) { continue }
                        let button = AlarmButton(text: "停止", textColor: .white, systemImageName: "stop.circle")
                        let alert = AlarmPresentation.Alert(title: "\(row.title) · \(row.body)", stopButton: button)
                        let attributes = AlarmAttributes(presentation: AlarmPresentation(alert: alert),
                            metadata: TicketMetadata(), tintColor: .orange)
                        let config = AlarmManager.AlarmConfiguration<TicketMetadata>.alarm(
                            schedule: .fixed(row.date), attributes: attributes)
                        do {
                            _ = try await manager.schedule(id: id, configuration: config)
                        } catch {
                            fallback.append(row)
                        }
                    }
                    notifications(fallback, done)
                } else {
                    notifications(rows, done)
                }
            }
            return
        }
        #endif
        notifications(rows, done)
    }

    // 不支持 AlarmKit、未授权或闹钟数达到系统上限时使用有声本地通知。
    private static func notifications(_ rows: [SaleAlarm], _ done: @escaping (String) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { requests in
            let own = requests.map { $0.identifier }.filter { $0.hasPrefix("ticket-sale-") }
            let available = max(0, 64 - (requests.count - own.count))
            let upcoming = rows.prefix(available)
            let wanted = Set(upcoming.map { $0.key })
            center.removePendingNotificationRequests(withIdentifiers: own.filter { !wanted.contains($0) })
            let group = DispatchGroup()
            let lock = NSLock()
            var failed = false
            for row in upcoming where row.date > Date() {
                let content = UNMutableNotificationContent()
                content.title = row.title
                content.body = row.body
                content.sound = .default
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, row.date.timeIntervalSinceNow), repeats: false)
                let request = UNNotificationRequest(identifier: row.key, content: content, trigger: trigger)
                group.enter()
                center.add(request) { error in
                    lock.lock()
                    if error != nil { failed = true }
                    lock.unlock()
                    group.leave()
                }
            }
            group.notify(queue: .main) {
                done(failed ? "error" : rows.count > available ? "partial" : rows.isEmpty ? "ok" : "notification")
            }
        }
    }
}

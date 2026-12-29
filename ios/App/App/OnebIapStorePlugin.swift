import Foundation
import StoreKit
import UIKit
import Capacitor

/// StoreKit 2 bridge used by lib/purchases. It never decides what a player owns: it hands
/// transaction ids to the web app, our server checks them with Apple, and only then does the web
/// app call `finish`. Anything unfinished is offered again on the next launch.
@objc(OnebIapStorePlugin)
public class OnebIapStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnebIapStorePlugin"
    public let jsName = "OnebIapStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unfinishedTransactions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restorePurchases", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manageSubscriptions", returnType: CAPPluginReturnPromise)
    ]

    private var updates: Task<Void, Never>?

    /// Renewals, Ask to Buy approvals and purchases made outside the app arrive here.
    override public func load() {
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard case .verified(let transaction) = result else { continue }
                self?.notifyListeners("transactionUpdated", data: Self.describe(transaction))
            }
        }
    }

    deinit {
        updates?.cancel()
    }

    @objc func getProducts(_ call: CAPPluginCall) {
        let ids = call.getArray("productIds", String.self) ?? []
        Task {
            do {
                let products = try await Product.products(for: ids)
                call.resolve(["products": products.map { ["productId": $0.id, "displayPrice": $0.displayPrice] }])
            } catch {
                call.reject("products_unavailable", nil, error)
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"),
              let token = UUID(uuidString: call.getString("appAccountToken") ?? "") else {
            call.reject("invalid_request")
            return
        }
        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [productId]).first else {
                    call.reject("unknown_product")
                    return
                }
                switch try await product.purchase(options: [.appAccountToken(token)]) {
                case .success(.verified(let transaction)):
                    call.resolve(["status": "purchased", "transactionId": String(transaction.id)])
                case .success(.unverified):
                    call.reject("unverified_transaction")
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                case .pending:
                    call.resolve(["status": "pending"])
                @unknown default:
                    call.reject("unknown_result")
                }
            } catch {
                call.reject("purchase_failed", nil, error)
            }
        }
    }

    @objc func unfinishedTransactions(_ call: CAPPluginCall) {
        Task {
            var found: [[String: Any]] = []
            for await result in Transaction.unfinished {
                if case .verified(let transaction) = result { found.append(Self.describe(transaction)) }
            }
            call.resolve(["transactions": found])
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        guard let id = UInt64(call.getString("transactionId") ?? "") else {
            call.reject("invalid_request")
            return
        }
        Task {
            for await result in Transaction.unfinished {
                if case .verified(let transaction) = result, transaction.id == id {
                    await transaction.finish()
                    break
                }
            }
            call.resolve()
        }
    }

    /// Asks the App Store for this Apple ID's purchases and returns what is currently owned.
    @objc func restorePurchases(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                var found: [[String: Any]] = []
                for await result in Transaction.currentEntitlements {
                    if case .verified(let transaction) = result { found.append(Self.describe(transaction)) }
                }
                call.resolve(["transactions": found])
            } catch {
                call.reject("restore_failed", nil, error)
            }
        }
    }

    /// Apple's own subscription sheet, where a member changes or cancels.
    @objc func manageSubscriptions(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = self.bridge?.viewController?.view.window?.windowScene else {
                call.reject("no_window")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch {
                call.reject("manage_failed", nil, error)
            }
        }
    }

    private static func describe(_ transaction: Transaction) -> [String: Any] {
        ["transactionId": String(transaction.id), "productId": transaction.productID]
    }
}

/// The app's bridge controller, so plugins that live in this target can be registered.
class OnebBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(OnebIapStorePlugin())
    }
}

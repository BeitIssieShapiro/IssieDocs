import UIKit
import React

// Opens the system print dialog for a PDF file
@objc(Printing)
class Printing: NSObject {

  @objc static func requiresMainQueueSetup() -> Bool { false }

  // Resolves when the dialog is closed: true if it was sent to a printer, false if cancelled
  @objc func printPDF(_ path: String, name: String,
                      resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.main.async {
      let url = URL(fileURLWithPath: path)
      guard UIPrintInteractionController.canPrint(url) else {
        reject("CANNOT_PRINT", "The file cannot be printed", nil)
        return
      }
      let info = UIPrintInfo(dictionary: nil)
      info.jobName = name
      info.outputType = .general
      let controller = UIPrintInteractionController.shared
      controller.printInfo = info
      controller.printingItem = url
      let shown = controller.present(animated: true) { _, completed, error in
        if let error = error {
          reject("PRINT_FAILED", error.localizedDescription, error)
        } else {
          resolve(completed)
        }
      }
      if !shown {
        reject("PRINT_FAILED", "The print dialog could not be opened", nil)
      }
    }
  }
}

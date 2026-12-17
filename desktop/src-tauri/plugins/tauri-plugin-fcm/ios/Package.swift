// swift-tools-version:5.5

import PackageDescription

let package = Package(
  name: "tauri-plugin-fcm",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v13),
  ],
  products: [
    .library(
      name: "tauri-plugin-fcm",
      type: .static,
      targets: ["tauri-plugin-fcm"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-fcm",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)

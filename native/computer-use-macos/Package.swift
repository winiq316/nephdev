// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "NephdevComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "NephdevComputerUseMacOSCore",
            targets: ["NephdevComputerUseMacOSCore"]
        ),
        .executable(
            name: "nephdev-computer-use-macos",
            targets: ["NephdevComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "NephdevComputerUseMacOSCore",
            path: "Sources/NephdevComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "NephdevComputerUseMacOS",
            dependencies: ["NephdevComputerUseMacOSCore"],
            path: "Sources/NephdevComputerUseMacOS"
        ),
        .testTarget(
            name: "NephdevComputerUseMacOSTests",
            dependencies: ["NephdevComputerUseMacOSCore"],
            path: "Tests/NephdevComputerUseMacOSTests"
        )
    ]
)

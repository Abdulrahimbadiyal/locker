    // Two apps from one code base: `locker` (EMI phones) and `tracker` (Safety Tracker).
    flavorDimensions += "app"
    productFlavors {
        create("locker") { dimension = "app" }
        create("tracker") {
            dimension = "app"
            applicationId = "com.locker.safety_tracker"
        }
    }

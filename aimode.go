package main

// aiModeAvailable is whether the app has AI mode: AI Mode… in the app menu and
// the button in the builders. Without it Insert → Equation… does nothing.
const aiModeAvailable = true

// aiBuilders names the builders that have AI help, "chart" or "table". None
// has yet, so neither shows the button.
var aiBuilders = []string{}

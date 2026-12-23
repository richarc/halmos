//go:build !aimode

package main

// aiModeAvailable decides whether the app shows AI mode: the button in the
// builders and AI Mode… in the menu. Off until the first AI feature that uses
// it ships; the aimode tag (aimode_on.go) turns it on in a development build.
const aiModeAvailable = false

// aiBuilders names the builders that have AI help.
var aiBuilders = []string{}

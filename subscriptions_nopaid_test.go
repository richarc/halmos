//go:build nopaid

package main

import "testing"

// A release build (wails3 task release adds the nopaid tag) hides them.
func TestSubscriptionsOffWithNopaid(t *testing.T) {
	if subscriptions {
		t.Fatal("subscriptions is on with the nopaid tag")
	}
}

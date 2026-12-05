//go:build !nopaid

package main

import "testing"

// A development build (no nopaid tag) shows subscriptions, so that work can
// still be tried.
func TestSubscriptionsOnByDefault(t *testing.T) {
	if !subscriptions {
		t.Fatal("subscriptions is off without the nopaid tag")
	}
}

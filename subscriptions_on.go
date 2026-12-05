//go:build !nopaid

package main

// subscriptions decides whether the app shows what depends on payment: the
// Subscription row and See Plans in Account…, and the plans and billing
// alert for a 402. Off in release builds (`wails3 task release` builds with
// the nopaid tag, subscriptions_off.go) until payment ships; on here, in
// development builds, so that work can still be tried. Account… and Word and
// LaTeX export are in every build: conversion is free for any connected
// account. Without it, PortalService sends no seat or pricing data to the
// frontend.
const subscriptions = true

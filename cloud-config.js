/**
 * @file cloud-config.js
 * @description Configuration module for the shared cloud database (Supabase).
 *
 * Setup Guide:
 * 1. Create a free Supabase project at https://supabase.com
 * 2. Execute `supabase-schema.sql` in the Supabase SQL Editor to set up tables, RLS policies, and triggers.
 * 3. Copy your project's URL and public anonymous (anon) key below.
 * 4. Set `enabled: true` to enable real-time cloud synchronization across devices.
 *    If `enabled: false` or if network requests fail, the application gracefully falls back to localStorage.
 */
window.SPOON_CLOUD_CONFIG = {
  /** @type {boolean} Set to true to activate cloud syncing with Supabase */
  enabled: true,

  /** @type {string} Provider identifier */
  provider: "supabase",

  /** @type {string} Supabase project API URL */
  supabaseUrl: "https://sudysoizwfddpladkzeo.supabase.co",

  /** @type {string} Supabase public anonymous API key */
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN1ZHlzb2l6d2ZkZHBsYWRremVvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc3OTMwMjQsImV4cCI6MjA5MzM2OTAyNH0.hv-k4qvN7bel-vEA0kbqOiionEu1nMoe3QezUA6ZosI",

  /** @type {string} Target table for claimed pub visits */
  table: "pub_claims",

  /** @type {string} Target table for peer validation votes */
  votesTable: "pub_claim_votes",

  /** @type {string} Supabase Storage bucket for visit proof photos */
  proofPhotoBucket: "pub-visit-proofs"
};

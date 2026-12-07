# A demo pair for the marked-pairs check (throwaway, #438).
# LINT.IfChange(demo_limit)
variable "demo_limit" {
  default = 11
}
# LINT.ThenChange(//demo/limit.ts:demo_limit)

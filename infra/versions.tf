terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Created by bootstrap.sh. Backend blocks cannot use variables.
  backend "gcs" {
    bucket = "stillshoko-tfstate"
    prefix = "terraform/state"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region

  # Budgets (and a few other APIs) reject user credentials unless a quota
  # project is set. Bill API calls to this project.
  user_project_override = true
  billing_project       = var.project_id
}

terraform {
  backend "s3" {
    bucket       = "terraform-state-bucket-adity"
    key          = "infrastructure"
    region       = "ap-south-1"
    use_lockfile = true
  }
}

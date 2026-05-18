# Example Terraform configuration for testing tf-graph
# This creates a simple null_resource graph to demonstrate
# tf-graph without needing real cloud credentials.

terraform {
  required_providers {
    null = {
      source  = "hashicorp/null"
      version = "~> 3.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.0"
    }
  }
}

# -------------------------------------------------
# Variables
# -------------------------------------------------
variable "environment" {
  description = "Environment name"
  type        = string
  default     = "dev"
}

variable "instance_count" {
  description = "Number of app instances"
  type        = number
  default     = 2
}

# -------------------------------------------------
# Random ID (simulates a generated resource)
# -------------------------------------------------
resource "random_id" "suffix" {
  byte_length = 4
}

# -------------------------------------------------
# Simulated VPC
# -------------------------------------------------
resource "null_resource" "vpc" {
  triggers = {
    environment = var.environment
    suffix      = random_id.suffix.hex
  }
}

# -------------------------------------------------
# Simulated Subnet (depends on VPC)
# -------------------------------------------------
resource "null_resource" "subnet_public" {
  triggers = {
    vpc_id = null_resource.vpc.id
  }

  depends_on = [null_resource.vpc]
}

resource "null_resource" "subnet_private" {
  triggers = {
    vpc_id = null_resource.vpc.id
  }

  depends_on = [null_resource.vpc]
}

# -------------------------------------------------
# Simulated Security Group (depends on VPC)
# -------------------------------------------------
resource "null_resource" "security_group" {
  triggers = {
    vpc_id = null_resource.vpc.id
  }

  depends_on = [null_resource.vpc]
}

# -------------------------------------------------
# Simulated App Instances (depend on subnet + sg)
# -------------------------------------------------
resource "null_resource" "app_instance" {
  count = var.instance_count

  triggers = {
    subnet_id        = null_resource.subnet_public.id
    security_group   = null_resource.security_group.id
    suffix           = random_id.suffix.hex
  }

  depends_on = [
    null_resource.subnet_public,
    null_resource.security_group,
  ]
}

# -------------------------------------------------
# Simulated Database (depends on private subnet + sg)
# -------------------------------------------------
resource "null_resource" "database" {
  triggers = {
    subnet_id      = null_resource.subnet_private.id
    security_group = null_resource.security_group.id
  }

  depends_on = [
    null_resource.subnet_private,
    null_resource.security_group,
  ]
}

# -------------------------------------------------
# Outputs
# -------------------------------------------------
output "vpc_id" {
  value = null_resource.vpc.id
}

output "app_instance_ids" {
  value = null_resource.app_instance[*].id
}

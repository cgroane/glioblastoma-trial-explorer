# Static site hosting: private S3 bucket + CloudFront (Origin Access Control).
# The bucket is never public — only this CloudFront distribution can read it.

variable "name_prefix" { type = string }
variable "account_id" { type = string }
variable "protect" { type = bool }

resource "aws_s3_bucket" "site" {
  bucket        = "${var.name_prefix}-site-${var.account_id}"
  force_destroy = !var.protect
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "site" {
  bucket = aws_s3_bucket.site.id
  versioning_configuration { status = "Enabled" } # rollback: previous manifest.json / pages are recoverable
}

resource "aws_s3_bucket_server_side_encryption_configuration" "site" {
  bucket = aws_s3_bucket.site.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "site" {
  bucket = aws_s3_bucket.site.id
  rule {
    id     = "expire-replaced-objects"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
    noncurrent_version_expiration { noncurrent_days = 30 }
  }
}

resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "${var.name_prefix}-site"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Only this distribution may read objects (aws:SourceArn), and only over TLS.
resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "CloudFrontReadOnly"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.site.arn}/*"
        Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } }
      },
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.site.arn, "${aws_s3_bucket.site.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
    ]
  })
}

# /trials/NCT123/ → /trials/NCT123/index.html. S3 (as a REST origin) has no directory indexes, and the
# distribution's default root object only applies to "/". Runs at the edge on every viewer request (sub-ms).
resource "aws_cloudfront_function" "index_rewrite" {
  name    = "${var.name_prefix}-index-rewrite"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var req = event.request;
      if (req.uri.endsWith('/')) req.uri += 'index.html';
      else if (!req.uri.split('/').pop().includes('.')) req.uri += '/index.html';
      return req;
    }
  JS
}

# ── Caching ───────────────────────────────────────────────────────────────────────────────────────────────
# Objects carry their own Cache-Control (set at upload). These policies let CloudFront honor it (min 0)
# while defining the cache key and compression.

resource "aws_cloudfront_cache_policy" "honor_origin" {
  name        = "${var.name_prefix}-honor-origin"
  comment     = "Respect object Cache-Control; HTML/manifest are short, hashed assets are immutable"
  min_ttl     = 0
  default_ttl = 300
  max_ttl     = 31536000
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    # Filters live in the query string but are applied client-side; excluding it from the cache key
    # means /?status=open and / share one cached object.
    query_strings_config { query_string_behavior = "none" }
  }
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_response_headers_policy" "security" {
  name = "${var.name_prefix}-security-headers"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = true
      override                   = true
    }
    content_type_options { override = true }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    # Next.js static export inlines small bootstrap scripts, so script-src needs 'unsafe-inline' (no server
    # to issue per-request nonces). Everything else is locked to same-origin.
    content_security_policy {
      content_security_policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
      override                = true
    }
  }
}

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  default_root_object = "index.html"
  price_class         = "PriceClass_100" # North America + Europe edges; cheapest, fine for this audience
  comment             = "${var.name_prefix} site"

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  default_cache_behavior {
    target_origin_id           = "site"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.honor_origin.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.index_rewrite.arn
    }
  }

  # Content-hashed build assets and versioned data snapshots never change → cache for a year.
  dynamic "ordered_cache_behavior" {
    for_each = ["/_next/static/*", "/data/snapshots/*"]
    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = "site"
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = ["GET", "HEAD"]
      cached_methods             = ["GET", "HEAD"]
      compress                   = true
      cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    }
  }

  # Private bucket + OAC: a missing key comes back as 403, not 404. Serve the site's 404 page for both.
  dynamic "custom_error_response" {
    for_each = [403, 404]
    content {
      error_code            = custom_error_response.value
      response_code         = 404
      response_page_path    = "/404.html"
      error_caching_min_ttl = 60
    }
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  # *.cloudfront.net certificate. A custom domain would add an ACM cert (us-east-1) and allow a
  # TLSv1.2_2021 minimum; the default cert doesn't support choosing the minimum version.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

output "bucket" { value = aws_s3_bucket.site.bucket }
output "bucket_arn" { value = aws_s3_bucket.site.arn }
output "distribution_id" { value = aws_cloudfront_distribution.site.id }
output "url" { value = "https://${aws_cloudfront_distribution.site.domain_name}" }

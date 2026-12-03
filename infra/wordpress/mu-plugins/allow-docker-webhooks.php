<?php
/**
 * Plugin Name: Allow Docker Internal Webhooks (Local Dev Only)
 * Description: Permits WooCommerce wp_safe_remote_post() webhook deliveries strictly to internal Docker service hostnames.
 */

if (!defined('ABSPATH')) {
    exit;
}

$allowed_docker_hosts = ['api', 'localhost', 'host.docker.internal'];

add_filter('http_request_host_is_external', function ($external, $host) use ($allowed_docker_hosts) {
    if (in_array($host, $allowed_docker_hosts, true)) {
        return true;
    }
    return $external;
}, 10, 2);

add_filter('http_request_args', function ($args, $url) use ($allowed_docker_hosts) {
    $host = parse_url($url, PHP_URL_HOST);
    if ($host && in_array($host, $allowed_docker_hosts, true)) {
        $args['reject_unsafe_urls'] = false;
    }
    return $args;
}, 10, 2);

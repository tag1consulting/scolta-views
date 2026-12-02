<?php

/**
 * @file
 * Adds an unpublished article and one only administrators may view.
 *
 * Run by access.js; "drush php:script measure/access.php cleanup" removes
 * them and content_access again.
 */

declare(strict_types=1);

use Drupal\node\Entity\Node;

$installer = \Drupal::service('module_installer');
if (($extra[0] ?? '') === 'cleanup') {
  $storage = \Drupal::entityTypeManager()->getStorage('node');
  $storage->delete($storage->loadByProperties(['title' => ['Unpublished probe', 'Restricted probe']]));
  $installer->uninstall(['content_access']);
  node_access_rebuild();
  return;
}

$installer->install(['content_access']);
content_access_set_settings(['per_node' => TRUE], 'article');
$created = \Drupal::time()->getRequestTime() + 86400;
$unpublished = Node::create(['type' => 'article', 'title' => 'Unpublished probe', 'status' => 0, 'created' => $created, 'body' => 'Probe text.']);
$unpublished->save();
$restricted = Node::create(['type' => 'article', 'title' => 'Restricted probe', 'created' => $created, 'body' => 'Probe text.']);
$restricted->save();
content_access_save_per_node_settings($restricted, ['view' => ['administrator'], 'view_own' => ['administrator']]);
node_access_rebuild();
echo json_encode(['unpublished' => $unpublished->id(), 'restricted' => $restricted->id()]);

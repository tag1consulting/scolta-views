<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Hook;

use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\StringTranslation\StringTranslationTrait;
use Tag1\Scolta\Export\ContentItem;

/**
 * Describes the index to Views, and adds what the listing reads to each page.
 */
class ScoltaViewsHooks {

  use StringTranslationTrait;

  public function __construct(protected ConfigFactoryInterface $configFactory) {}

  /**
   * Implements hook_views_data().
   *
   * One column per fragment key the listing can show, plus one per mapped
   * sort and filter dimension.
   */
  #[Hook('views_data')]
  public function viewsData(): array {
    $mappings = $this->configFactory->get('scolta.settings')->get('field_mappings');
    $data['scolta_index']['table'] = [
      'group' => $this->t('Scolta index'),
      'base' => [
        'field' => 'url',
        'title' => $this->t('Scolta index (client side)'),
        'help' => $this->t('Pages in the Scolta index, filtered, sorted and paged in the browser.'),
        'query_id' => 'scolta',
      ],
    ];
    $columns = [
      'title' => $this->t('Title'),
      'url' => $this->t('URL'),
      'date' => $this->t('Date changed (Y-m-d)'),
      'type' => $this->t('Content type'),
      'entity_type' => $this->t('Entity type'),
      'entity_id' => $this->t('Entity ID'),
      'image' => $this->t('Image URL'),
    ];
    foreach ($columns as $key => $title) {
      $data['scolta_index'][$key] = [
        'title' => $title,
        'help' => $this->t('Fragment value %key.', ['%key' => $key]),
        'field' => ['id' => 'scolta', 'source' => $key === 'url' ? 'url' : 'meta'],
      ];
    }
    foreach (['date', ...array_values($mappings['sortable'] ?? [])] as $dimension) {
      $data['scolta_index'][$dimension] = ($data['scolta_index'][$dimension] ?? []) + [
        'title' => $dimension,
        'help' => $this->t('Sort dimension %key.', ['%key' => $dimension]),
        'field' => ['id' => 'scolta', 'source' => 'meta'],
      ];
      $data['scolta_index'][$dimension]['sort'] = ['id' => 'standard'];
    }
    foreach ($mappings['filters'] ?? [] as $dimension) {
      $data['scolta_index'][$dimension] = [
        'title' => $data['scolta_index'][$dimension]['title'] ?? $dimension,
        'help' => $this->t('Filter dimension %key.', ['%key' => $dimension]),
        'field' => ['id' => 'scolta', 'source' => 'filters'],
        'filter' => ['id' => 'scolta'],
        'argument' => ['id' => 'scolta'],
      ] + ($data['scolta_index'][$dimension] ?? []);
    }
    return $data;
  }

  /**
   * Implements hook_scolta_content_item_alter().
   *
   * Rows render from the fragment alone, so the entity type, id and first
   * image go into its metadata. Scolta's field mapping joins the labels of a
   * multiple value reference field into one string; each label becomes its
   * own filter value instead, so "all of" can match them.
   */
  #[Hook('scolta_content_item_alter')]
  public function contentItemAlter(ContentItem &$item, FieldableEntityInterface $entity): void {
    $metadata = $item->metadata + [
      'entity_type' => $entity->getEntityTypeId(),
      'entity_id' => (string) $entity->id(),
    ];
    foreach ($entity->getFields() as $field) {
      if ($field->getFieldDefinition()->getType() === 'image' && $field->entity) {
        $metadata['image'] = $field->entity->createFileUrl();
        break;
      }
    }

    $filters = $item->filters;
    foreach ($this->configFactory->get('scolta.settings')->get('field_mappings.filters') ?? [] as $name => $dimension) {
      if ($entity->hasField($name) && $entity->get($name)->count() > 1 && $entity->get($name)->getFieldDefinition()->getType() === 'entity_reference') {
        $filters[$dimension] = array_map(fn($referenced) => $referenced->label(), $entity->get($name)->referencedEntities());
      }
    }

    $item = $item->cloneWith(['metadata' => $metadata, 'filters' => $filters]);
  }

}

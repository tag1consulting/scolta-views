<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\style;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\scolta_views\ScoltaIndex;
use Drupal\views\Attribute\ViewsStyle;
use Drupal\views\Plugin\views\style\StylePluginBase;

/**
 * An empty container the browser fills from the listing spec.
 */
#[ViewsStyle(
  id: 'scolta_listing',
  title: new TranslatableMarkup('Scolta listing'),
  help: new TranslatableMarkup('Rows rendered in the browser from the Scolta index.'),
  display_types: ['normal'],
  base: ['scolta_index'],
)]
class ScoltaListing extends StylePluginBase {

  /**
   * {@inheritdoc}
   */
  protected $usesRowPlugin = TRUE;

  /**
   * {@inheritdoc}
   */
  protected $usesFields = TRUE;

  public function __construct(array $configuration, $plugin_id, $plugin_definition, protected ScoltaIndex $index) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  public function evenEmpty() {
    return TRUE;
  }

  /**
   * {@inheritdoc}
   */
  public function render() {
    $build['#cache']['tags'] = ['scolta_search_index'];
    // Views skips the query build on invalid exposed input; the form shows
    // the error, and there is no listing to run.
    if (!$this->view->query->spec) {
      return $build;
    }
    $hash = $this->index->ensureSortsFile();
    if ($hash === NULL) {
      $build['#markup'] = $this->t('The Scolta index has not been built yet.');
      return $build;
    }
    $id = $this->view->dom_id;
    $spec = $this->view->query->spec;
    // Fetched alongside the scripts rather than after them, which saves two
    // round trips before the first row.
    $files = $spec['sort'] ? ["scolta.$hash.facets", "scolta-views.$hash.sorts"] : ["scolta.$hash.facets"];
    $preload = fn($file) => [
      ['rel' => 'preload', 'href' => $this->index->url() . $file, 'as' => 'fetch', 'crossorigin' => 'anonymous'],
      FALSE,
    ];
    return $build + [
      '#type' => 'container',
      '#attributes' => ['data-scolta-views' => $id],
      '#attached' => [
        'html_head_link' => array_map($preload, $files),
        'library' => ['scolta_views/listing'],
        'drupalSettings' => [
          'scoltaViews' => [
            $id => $spec + [
              'index' => ['url' => $this->index->url(), 'hash' => $hash],
            ],
          ],
        ],
      ],
      'empty' => [
        '#type' => 'container',
        '#attributes' => ['data-scolta-views-empty' => '', 'hidden' => 'hidden'],
        'area' => $this->displayHandler->renderArea('empty', TRUE),
      ],
    ];
  }

}

<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\pager;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\views\Attribute\ViewsPager;
use Drupal\views\Plugin\views\pager\Some;

/**
 * A fixed number of items with a button that appends the next ones.
 *
 * Only the Scolta listing renders the button, in the browser.
 */
#[ViewsPager(
  id: 'scolta_load_more',
  title: new TranslatableMarkup('Load more (Scolta listing only)'),
  help: new TranslatableMarkup('Show a fixed number of items and a button that appends the next ones.'),
  display_types: ['basic'],
)]
class LoadMore extends Some {

  /**
   * {@inheritdoc}
   */
  public function summaryTitle() {
    return $this->formatPlural($this->options['items_per_page'], 'Load more, @count item', 'Load more, @count items', ['@count' => $this->options['items_per_page']]);
  }

}

import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';
import { entityType } from './schemaTypes/entity';
import { pageType } from './schemaTypes/page';
import { noticeType } from './schemaTypes/notice';
import { documentType } from './schemaTypes/document';
import { personType } from './schemaTypes/person';
import { productType } from './schemaTypes/product';
import { siteSettingsType } from './schemaTypes/siteSettings';

export default defineConfig({
  name: 'hasiru-shanti',
  title: 'Hasiru Shanti Groups',
  projectId: process.env.SANITY_PROJECT_ID || 'placeholder',
  dataset: process.env.SANITY_DATASET || 'production',
  plugins: [
    structureTool({
      structure: (S) =>
        S.list()
          .title('Content')
          .items([
            S.documentTypeListItem('entity').title('Legal entities'),
            S.divider(),
            S.listItem()
              .title('Co-operative society')
              .child(
                S.list()
                  .title('Co-operative society')
                  .items([
                    S.documentList().title('Pages').filter('_type == "page" && entity->slug.current == "cooperative"'),
                    S.documentList().title('Notices').filter('_type == "notice" && entity->slug.current == "cooperative"'),
                    S.documentList().title('Products').filter('_type == "product" && entity->slug.current == "cooperative"'),
                  ]),
              ),
            S.listItem()
              .title('Trust')
              .child(
                S.list()
                  .title('Trust')
                  .items([
                    S.documentList().title('Pages').filter('_type == "page" && entity->slug.current == "trust"'),
                    S.documentList().title('Notices').filter('_type == "notice" && entity->slug.current == "trust"'),
                    S.documentList().title('Products').filter('_type == "product" && entity->slug.current == "trust"'),
                  ]),
              ),
            S.listItem()
              .title('Company')
              .child(
                S.list()
                  .title('Company')
                  .items([
                    S.documentList().title('Pages').filter('_type == "page" && entity->slug.current == "company"'),
                    S.documentList().title('Notices').filter('_type == "notice" && entity->slug.current == "company"'),
                    S.documentList().title('Products').filter('_type == "product" && entity->slug.current == "company"'),
                  ]),
              ),
            S.divider(),
            S.listItem()
              .title('Shared content')
              .child(
                S.list()
                  .title('Shared content')
                  .items([
                    S.documentList().title('Shared pages').filter('_type == "page" && !defined(entity)'),
                    S.documentTypeListItem('siteSettings').title('Site settings'),
                    S.documentTypeListItem('person').title('People'),
                    S.documentTypeListItem('document').title('Downloads'),
                  ]),
              ),
          ]),
    }),
  ],
  schema: {
    types: [entityType, pageType, noticeType, documentType, personType, productType, siteSettingsType],
  },
});

"""
Avoiding direct model imports in here so that we can import these functions into places
that should not initiate the Django app registry.

Modified from:
https://github.com/learningequality/kolibri/blob/0f6bb6781a4453cd9fdc836d52b65dd69e395b20/kolibri/core/content/utils/search.py
Base language labels, empty labels and the EmptyResultSet guard ported from:
https://github.com/learningequality/kolibri/blob/500c65315062b65de91c2af318a63b8774b28d02/kolibri/core/content/utils/search.py

With model import references changed to either contentcuration or kolibri_public as appropriate
and any non-Postgres logic removed in favour of Postgres only.
"""
import hashlib

from django.contrib.postgres.aggregates import BitOr
from django.core.cache import cache
from django.core.exceptions import EmptyResultSet
from django.db.models import Case
from django.db.models import F
from django.db.models import Max
from django.db.models import Value
from django.db.models import When
from kolibri_public.utils.languages import build_base_language_labels
from le_utils.constants import content_kinds
from le_utils.constants import modalities
from le_utils.constants.labels.accessibility_categories import (
    ACCESSIBILITYCATEGORIESLIST,
)
from le_utils.constants.labels.learning_activities import LEARNINGACTIVITIESLIST
from le_utils.constants.labels.levels import LEVELSLIST
from le_utils.constants.labels.needs import NEEDSLIST
from le_utils.constants.labels.subjects import SUBJECTSLIST


contentnode_metadata_lookup = {
    "learning_activities": LEARNINGACTIVITIESLIST,
    "categories": SUBJECTSLIST,
    "grade_levels": LEVELSLIST,
    "accessibility_labels": ACCESSIBILITYCATEGORIESLIST,
    "learner_needs": NEEDSLIST,
}
contentnode_empty_labels = {
    "languages": [],
    "base_languages": [],
    "channels": [],
    **{key: [] for key in contentnode_metadata_lookup},
}
contentnode_metadata_bitmasks = {}
contentnode_bitmask_fieldnames = {}

channelmetadata_metadata_lookup = {
    "categories": SUBJECTSLIST,
}
channelmetadata_empty_labels = {
    "languages": [],
    "countries": [],
    **{key: [] for key in channelmetadata_metadata_lookup},
}
channelmetadata_metadata_bitmasks = {}
channelmetadata_bitmask_fieldnames = {}


def _populate_bitmask_data(metadata_lookup, metadata_bitmasks, bitmask_fieldnames):

    for key, labels in metadata_lookup.items():
        bitmask_lookup = {}
        i = 0
        while (chunk := labels[i : i + 64]) :
            bitmask_field_name = "{}_bitmask_{}".format(key, i)
            bitmask_fieldnames[bitmask_field_name] = []
            for j, label in enumerate(chunk):
                info = {
                    "bitmask_field_name": bitmask_field_name,
                    "field_name": key,
                    "bits": 2 ** j,
                    "label": label,
                }
                bitmask_lookup[label] = info
                bitmask_fieldnames[bitmask_field_name].append(info)
            i += 64
        metadata_bitmasks[key] = bitmask_lookup


_populate_bitmask_data(
    contentnode_metadata_lookup,
    contentnode_metadata_bitmasks,
    contentnode_bitmask_fieldnames,
)
_populate_bitmask_data(
    channelmetadata_metadata_lookup,
    channelmetadata_metadata_bitmasks,
    channelmetadata_bitmask_fieldnames,
)


def _get_available_language_objects(base_queryset):
    # Updated to use contentcuration Language model
    from contentcuration.models import Language

    return Language.objects.filter(
        id__in=base_queryset.exclude(lang=None)
        .values_list("lang_id", flat=True)
        .distinct()
    )


def _get_available_languages(base_queryset):
    langs = _get_available_language_objects(base_queryset).values(
        # Updated to use contentcuration field names
        # Convert language objects to dicts mapped to the kolibri field names
        "id",
        lang_name=F("native_name"),
    )
    return list(langs)


def _get_available_channels(base_queryset):
    # Updated to use the kolibri_public ChannelMetadata model
    from kolibri_public.models import ChannelMetadata

    return list(
        ChannelMetadata.objects.filter(
            id__in=base_queryset.values_list("channel_id", flat=True).distinct()
        ).values("id", "name")
    )


def _get_available_channel_languages(base_queryset):
    from contentcuration.models import Language

    return list(
        Language.objects.filter(public_channels__in=base_queryset)
        .values("id", lang_name=F("native_name"))
        .distinct()
    )


def _get_available_countries(base_queryset):
    from contentcuration.models import Country

    return list(
        Country.objects.filter(public_channels__in=base_queryset)
        .values("code", "name")
        .distinct()
    )


def _labels_cache_key(prefix, base_queryset):
    # Updated to use the kolibri_public ChannelMetadata model
    from kolibri_public.models import ChannelMetadata

    try:
        query_hash = hashlib.md5(str(base_queryset.query).encode("utf8")).hexdigest()
    except EmptyResultSet:
        return None
    content_cache_key = str(
        ChannelMetadata.objects.all().aggregate(updated=Max("last_updated"))["updated"]
    )
    return "{}:{}:{}".format(prefix, content_cache_key, query_hash)


def get_channel_available_metadata_labels(base_queryset):
    cache_key = _labels_cache_key("channel-labels", base_queryset)
    if cache_key is None:
        return channelmetadata_empty_labels
    if cache_key not in cache:
        base_queryset = base_queryset.order_by()
        aggregates = {}
        for field in channelmetadata_bitmask_fieldnames:
            field_agg = field + "_agg"
            aggregates[field_agg] = BitOr(field)
        output = {}
        if aggregates:
            agg = base_queryset.aggregate(**aggregates)
            for field, values in channelmetadata_bitmask_fieldnames.items():
                bit_value = agg[field + "_agg"]
                for value in values:
                    if value["field_name"] not in output:
                        output[value["field_name"]] = []
                    if bit_value is not None and bit_value & value["bits"]:
                        output[value["field_name"]].append(value["label"])
        output["languages"] = _get_available_channel_languages(base_queryset)
        output["countries"] = _get_available_countries(base_queryset)
        cache.set(cache_key, output, timeout=None)
    return cache.get(cache_key)


# Remove the SQLite Bitwise OR definition as not needed.


def get_contentnode_available_metadata_labels(base_queryset):
    cache_key = _labels_cache_key("search-labels-v2", base_queryset)
    if cache_key is None:
        return contentnode_empty_labels
    if cache_key not in cache:
        base_queryset = base_queryset.order_by()
        aggregates = {}
        for field in contentnode_bitmask_fieldnames:
            field_agg = field + "_agg"
            aggregates[field_agg] = BitOr(field)
        output = {}
        agg = base_queryset.aggregate(**aggregates)
        for field, values in contentnode_bitmask_fieldnames.items():
            bit_value = agg[field + "_agg"]
            for value in values:
                if value["field_name"] not in output:
                    output[value["field_name"]] = []
                if bit_value is not None and bit_value & value["bits"]:
                    output[value["field_name"]].append(value["label"])
        output["base_languages"] = build_base_language_labels(
            _get_available_language_objects(
                base_queryset.exclude(kind=content_kinds.TOPIC)
            ).values_list("id", "lang_code", "native_name")
        )
        output["languages"] = _get_available_languages(base_queryset)
        output["channels"] = _get_available_channels(base_queryset)
        cache.set(cache_key, output, timeout=None)
    return cache.get(cache_key)


def get_all_contentnode_label_metadata():
    # Updated to use the kolibri_public ContentNode model
    from kolibri_public.models import ContentNode

    return get_contentnode_available_metadata_labels(
        ContentNode.objects.filter(available=True)
    )


def annotate_label_bitmasks(queryset, bitmask_fieldnames):
    update_statements = {}
    for bitmask_fieldname, label_info in bitmask_fieldnames.items():
        update_statements[bitmask_fieldname] = sum(
            Case(
                When(
                    **{
                        info["field_name"] + "__contains": info["label"],
                        "then": Value(info["bits"]),
                    }
                ),
                default=Value(0),
            )
            for info in label_info
        )
    queryset.update(**update_statements)


def annotate_contentnode_label_bitmasks(queryset):
    return annotate_label_bitmasks(queryset, contentnode_bitmask_fieldnames)


def annotate_modality(queryset):
    """Update queryset to annotate `modality` field based on `options.modality`"""
    queryset = queryset.filter(options__contains='"modality":')

    when_statements = [
        When(
            options__contains=f'"modality": "{modality_value}"',
            then=Value(modality_value),
        )
        for modality_value, _ in modalities.choices
    ]

    queryset.update(modality=Case(*when_statements))


def annotate_channelmetadata_label_bitmasks(queryset):
    return annotate_label_bitmasks(queryset, channelmetadata_bitmask_fieldnames)


def has_all_labels(queryset, metadata_bitmasks, field_name, labels):
    bitmasks = metadata_bitmasks[field_name]
    bits = {}
    for label in labels:
        if label in bitmasks:
            bitmask_fieldname = bitmasks[label]["bitmask_field_name"]
            if bitmask_fieldname not in bits:
                bits[bitmask_fieldname] = 0
            bits[bitmask_fieldname] += bitmasks[label]["bits"]

    filters = {}
    annotations = {}
    for bitmask_fieldname, bits in bits.items():
        annotation_fieldname = "{}_{}".format(bitmask_fieldname, "masked")
        # To get the correct result, i.e. an AND that all the labels are present,
        # we need to check that the aggregated value is euqal to the bits.
        # If we wanted an OR (which would check for any being present),
        # we would have to use GREATER THAN 0 here.
        filters[annotation_fieldname] = bits
        # This ensures that the annotated value is the result of the AND operation
        # so if all the values are present, the result will be the same as the bits
        # but if any are missing, it will not be equal to the bits, but will only be
        # 0 if none of the bits are present.
        annotations[annotation_fieldname] = F(bitmask_fieldname).bitand(bits)

    return queryset.annotate(**annotations).filter(**filters)

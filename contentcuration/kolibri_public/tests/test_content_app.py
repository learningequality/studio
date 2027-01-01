"""
To run this test, type this in command line <kolibri manage test -- kolibri.core.content>
"""
import datetime
import re
import uuid
from calendar import timegm

from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from django.db.models import Max
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils.http import http_date
from kolibri_public import models
from kolibri_public.search import contentnode_metadata_bitmasks
from kolibri_public.tests.base import ChannelBuilder
from kolibri_public.tests.base import OKAY_TAG
from kolibri_public.views import ChannelMetadataFilter
from kolibri_public.views import ContentNodeFilter
from le_utils.constants import content_kinds
from le_utils.constants import modalities
from le_utils.constants.labels import learning_activities
from rest_framework.test import APITestCase

from contentcuration.models import generate_storage_url
from contentcuration.models import Language


kind_activity_map = {
    content_kinds.EXERCISE: "practice",
    content_kinds.VIDEO: "watch",
    content_kinds.AUDIO: "listen",
    content_kinds.DOCUMENT: "read",
    content_kinds.HTML5: "explore",
}


def infer_learning_activity(kind):
    activity = kind_activity_map.get(kind)
    if activity:
        return [activity]
    return []


class ContentNodeAPIBase(object):
    @classmethod
    def setUpTestData(cls):
        call_command("loadconstants")
        # le_utils has no es-419 language.
        Language.objects.create(id="es-419", lang_code="es", lang_subcode="419")
        builder = ChannelBuilder()
        builder.insert_into_default_db()
        models.ContentNode.objects.all().update(available=True)
        cls.root = models.ContentNode.objects.get(id=builder.root_node["id"])
        cls.is_prereq = models.ContentNode.objects.exclude(
            kind=content_kinds.TOPIC
        ).first()
        cls.has_prereq = models.ContentNode.objects.exclude(kind=content_kinds.TOPIC)[1]
        cls.has_prereq.has_prerequisite.add(cls.is_prereq)
        cls.channel_data = builder.channel

    def _get(self, *args, **kwargs):
        return self.client.get(*args, **kwargs)

    def _assert_headers(self, response, last_updated):
        self.assertEqual(response.headers["Vary"], "Accept")
        self.assertEqual(
            response.headers["Cache-Control"],
            "max-age=300, public, stale-while-revalidate=100",
        )
        self.assertEqual(
            response.headers["Last-Modified"],
            http_date(timegm(last_updated.utctimetuple())),
        )

    def map_language(self, lang):
        if lang:
            return {
                f: getattr(lang, f)
                for f in [
                    "id",
                    "lang_code",
                    "lang_subcode",
                    "lang_name",
                    "lang_direction",
                ]
            }

    def _assert_node(self, actual, expected):
        assessmentmetadata = (
            expected.assessmentmetadata.all()
            .values(
                "assessment_item_ids",
                "number_of_assessments",
                "mastery_model",
                "randomize",
                "is_manipulable",
                "contentnode",
            )
            .first()
        )
        thumbnail = None
        files = []
        for f in expected.files.all():
            "local_file__id",
            "local_file__available",
            "local_file__file_size",
            "local_file__extension",
            "lang_id",
            file = {}
            for field in [
                "id",
                "priority",
                "preset",
                "supplementary",
                "thumbnail",
            ]:
                file[field] = getattr(f, field)
            file["checksum"] = f.local_file_id
            for field in [
                "available",
                "file_size",
                "extension",
            ]:
                file[field] = getattr(f.local_file, field)
            file["lang"] = self.map_language(f.lang)
            file["storage_url"] = generate_storage_url(
                "{}.{}".format(file["checksum"], file["extension"])
            )
            files.append(file)
            if f.thumbnail:
                thumbnail = generate_storage_url(
                    "{}.{}".format(file["checksum"], file["extension"])
                )
        self.assertEqual(
            actual,
            {
                "id": expected.id,
                "available": expected.available,
                "author": expected.author,
                "channel_id": expected.channel_id,
                "coach_content": expected.coach_content,
                "content_id": expected.content_id,
                "description": expected.description,
                "duration": expected.duration,
                "learning_activities": expected.learning_activities.split(",")
                if expected.learning_activities
                else [],
                "learner_needs": expected.learner_needs.split(",")
                if expected.learner_needs
                else [],
                "grade_levels": expected.grade_levels.split(",")
                if expected.grade_levels
                else [],
                "resource_types": expected.resource_types.split(",")
                if expected.resource_types
                else [],
                "accessibility_labels": expected.accessibility_labels.split(",")
                if expected.accessibility_labels
                else [],
                "categories": expected.categories.split(",")
                if expected.categories
                else [],
                "kind": expected.kind,
                "lang": self.map_language(expected.lang),
                "license_description": expected.license_description,
                "license_name": expected.license_name,
                "license_owner": expected.license_owner,
                "num_coach_contents": expected.num_coach_contents,
                "options": expected.options,
                "parent": expected.parent_id,
                "sort_order": expected.sort_order,
                "title": expected.title,
                "lft": expected.lft,
                "rght": expected.rght,
                "tree_id": expected.tree_id,
                "modality": expected.modality,
                "ancestors": [],
                "tags": list(
                    expected.tags.all()
                    .order_by("tag_name")
                    .values_list("tag_name", flat=True)
                ),
                "thumbnail": thumbnail,
                "assessmentmetadata": assessmentmetadata,
                "is_leaf": expected.kind != "topic",
                "files": files,
            },
        )

    def _assert_nodes(self, data, nodes):
        for actual, expected in zip(
            sorted(data, key=lambda x: x["id"]), sorted(nodes, key=lambda x: x.id)
        ):
            self._assert_node(actual, expected)

    def test_contentnode_list(self):
        nodes = self.root.get_descendants(include_self=True).filter(available=True)
        expected_output = len(nodes)
        response = self._get(reverse("publiccontentnode-list"))
        self.assertEqual(len(response.data), expected_output)
        self._assert_nodes(response.data, nodes)

    def test_contentnode_list_labels(self):
        nodes = self.root.get_descendants(include_self=True).filter(available=True)
        response = self._get(reverse("publiccontentnode-list"), data={"max_results": 1})
        node_languages = Language.objects.filter(contentnode__in=nodes)
        self.assertEqual(
            len(response.data["labels"]["languages"]), node_languages.distinct().count()
        )
        for lang in response.data["labels"]["languages"]:
            self.assertTrue(
                node_languages.filter(native_name=lang["lang_name"]).exists()
            )

    def test_contentnode_list_headers(self):
        channel = models.ChannelMetadata.objects.get()
        channel.last_updated = datetime.datetime.now()
        channel.save()
        response = self._get(reverse("publiccontentnode-list"))
        self._assert_headers(response, channel.last_updated)

    def _recurse_and_assert(self, data, nodes, recursion_depth=0):
        recursion_depths = []
        for actual, expected in zip(data, nodes):
            children = actual.pop("children", None)
            self._assert_node(actual, expected)
            if children:
                child_nodes = models.ContentNode.objects.filter(
                    available=True, parent=expected
                )
                if children["more"] is None:
                    self.assertEqual(len(child_nodes), len(children["results"]))
                else:
                    self.assertGreater(len(child_nodes), len(children["results"]))
                    self.assertEqual(children["more"]["id"], expected.id)
                    self.assertEqual(
                        children["more"]["params"]["next__gt"], child_nodes[11].rght
                    )
                    self.assertEqual(
                        children["more"]["params"]["depth"], 2 - recursion_depth
                    )
                    if self.baseurl:
                        self.assertEqual(
                            children["more"]["params"]["baseurl"], self.baseurl
                        )
                recursion_depths.append(
                    self._recurse_and_assert(
                        children["results"],
                        child_nodes,
                        recursion_depth=recursion_depth + 1,
                    )
                )
        return recursion_depth if not recursion_depths else max(recursion_depths)

    def test_contentnode_tree_invalid_uuid(self):
        invalid_uuid = "8f0a5b9d89795"

        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": invalid_uuid})
        )

        self.assertEqual(response.status_code, 400)

        self.assertEqual(response.data["error"], "Invalid UUID format.")

    def test_contentnode_tree(self):
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
        )
        self._recurse_and_assert([response.data], [self.root])

    def test_contentnode_tree_uppercase_id(self):
        lowercase_response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
        )
        uppercase_response = self._get(
            reverse(
                "publiccontentnode_tree-detail", kwargs={"pk": self.root.id.upper()}
            )
        )

        self.assertEqual(uppercase_response.status_code, 200)
        self.assertIn("children", uppercase_response.data)
        self.assertEqual(uppercase_response.data, lowercase_response.data)

    def test_contentnode_tree_headers(self):
        channel = models.ChannelMetadata.objects.get()
        channel.last_updated = datetime.datetime.now()
        channel.save()
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
        )
        self._assert_headers(response, channel.last_updated)

    def test_contentnode_tree_filtered_queryset_node(self):
        response = self.client.get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
            + "?parent={}".format(uuid.uuid4().hex)
        )
        self.assertEqual(response.status_code, 404)

    def test_contentnode_tree_depth_1(self):
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id}),
            data={"depth": 1},
        )
        self._recurse_and_assert([response.data], [self.root])

    def test_contentnode_tree_singleton_path(self):
        builder = ChannelBuilder(levels=5, num_children=1)
        builder.insert_into_default_db()
        models.ContentNode.objects.all().update(available=True)
        root = models.ContentNode.objects.get(id=builder.root_node["id"])
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": root.id})
        )
        max_depth = self._recurse_and_assert([response.data], [root])
        # Should recurse all the way down the tree through a total of 6 levels
        # including the root.
        self.assertEqual(max_depth, 6)

    def test_contentnode_tree_singleton_child(self):
        builder = ChannelBuilder(levels=5, num_children=2)
        builder.insert_into_default_db()
        models.ContentNode.objects.all().update(available=True)
        root = models.ContentNode.objects.get(id=builder.root_node["id"])
        first_child = root.children.first()
        first_child.available = False
        first_child.save()
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": root.id})
        )
        max_depth = self._recurse_and_assert([response.data], [root])
        # Should recurse an extra level to find multiple descendants under the first grandchild.
        self.assertEqual(max_depth, 3)

    def test_contentnode_tree_singleton_grandchild(self):
        builder = ChannelBuilder(levels=5, num_children=2)
        builder.insert_into_default_db()
        models.ContentNode.objects.all().update(available=True)
        root = models.ContentNode.objects.get(id=builder.root_node["id"])
        first_grandchild = root.children.first().children.first()
        first_grandchild.available = False
        first_grandchild.save()
        response = self._get(
            reverse("publiccontentnode_tree-detail", kwargs={"pk": root.id})
        )
        max_depth = self._recurse_and_assert([response.data], [root])
        # Should recurse an extra level to find multiple descendants under the first child.
        self.assertEqual(max_depth, 3)


class ContentNodeAPITestCase(ContentNodeAPIBase, APITestCase):
    """
    Testcase for content API methods
    """

    def _list_ids(self, **params):
        response = self._get(reverse("publiccontentnode-list"), data=params)
        self.assertEqual(response.status_code, 200)
        return {node["id"] for node in response.data}

    def _available_ids(self):
        return set(
            models.ContentNode.objects.filter(available=True).values_list(
                "id", flat=True
            )
        )

    def _insert_tree(self, levels=2, num_children=2):
        # Its lft/rght ranges overlap the fixture tree's; only tree_id tells them apart.
        builder = ChannelBuilder(levels=levels, num_children=num_children)
        builder.insert_into_default_db()
        models.ContentNode.objects.all().update(available=True)
        return builder

    def _set_modality(self, node, modality):
        models.ContentNode.objects.filter(id=node.id).update(modality=modality)

    def _mark_lesson_and_course(self):
        lesson, course = (
            models.ContentNode.objects.filter(kind=content_kinds.TOPIC)
            .exclude(parent=None)
            .order_by("lft")[:2]
        )
        self._set_modality(lesson, modalities.LESSON)
        self._set_modality(course, modalities.COURSE)
        return lesson, course

    def test_contentnode_list_base_language_labels(self):
        Language.objects.create(id="qaa-ZZ", lang_code="qaa", native_name="Later name")
        Language.objects.create(id="qaa-AA", lang_code="qaa", native_name="First name")
        Language.objects.create(id="qab", lang_code="qab", native_name="")
        resources = models.ContentNode.objects.exclude(kind=content_kinds.TOPIC)
        for resource, lang_id in zip(
            resources, ["es-MX", "es-419", "fuv", "qaa-ZZ", "qaa-AA", "qab"]
        ):
            models.ContentNode.objects.filter(id=resource.id).update(lang_id=lang_id)
        topic = models.ContentNode.objects.filter(kind=content_kinds.TOPIC).first()
        models.ContentNode.objects.filter(id=topic.id).update(lang_id="de")

        response = self._get(reverse("publiccontentnode-list"), data={"max_results": 5})

        self.assertEqual(response.status_code, 200)
        labels = response.data["labels"]
        self.assertEqual(
            labels["base_languages"],
            [
                {"id": "es", "lang_name": "Español"},
                {"id": "ff", "lang_name": "Fulfulde, Pulaar, Pular"},
                {"id": "qaa", "lang_name": "First name"},
                {"id": "qab", "lang_name": "qab"},
            ],
        )
        for language in labels["languages"]:
            self.assertEqual(set(language), {"id", "lang_name"})
        self.assertIn("de", [language["id"] for language in labels["languages"]])

    def test_contentnode_list_labels_for_empty_result(self):
        response = self._get(
            reverse("publiccontentnode-list"),
            data={"max_results": 5, "descendant_of": uuid.uuid4().hex},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["results"], [])
        labels = response.data["labels"]
        for key in ("base_languages", "languages", "channels"):
            self.assertIn(key, labels)
        for key, values in labels.items():
            self.assertEqual(values, [], key)

    def test_base_languages_partial_index(self):
        index_name = "kolibri_pub_tree_lang_lft_idx"
        table = models.ContentNode._meta.db_table
        with connection.cursor() as cursor:
            constraints = connection.introspection.get_constraints(cursor, table)
            cursor.execute(
                "SELECT indexdef FROM pg_indexes WHERE indexname = %s", [index_name]
            )
            (indexdef,) = cursor.fetchone()

        self.assertEqual(
            constraints[index_name]["columns"],
            ["tree_id", "lang_id", "lft"],
        )
        self.assertTrue(indexdef.endswith("WHERE available"), indexdef)

    def _insert_language_trees(self):
        # Measured on Postgres 16: the planner picks the index for both checks
        # at these 4,220 analyzed rows, and not at 26.
        language_ids = ("es", "es-MX", "en", "fr", None)
        first_tree_id = (
            models.ContentNode.objects.aggregate(Max("tree_id"))["tree_id__max"] + 1
        )
        roots = []
        for tree_id in range(first_tree_id, first_tree_id + 20):
            channel_id = uuid.uuid4().hex
            root = {
                "id": uuid.uuid4().hex,
                "lft": 1,
                "level": 0,
                "kind": content_kinds.TOPIC,
            }
            nodes = [root]
            lft = 2
            for topic_index in range(10):
                topic = {
                    "id": uuid.uuid4().hex,
                    "lft": lft,
                    "level": 1,
                    "parent_id": root["id"],
                    "kind": content_kinds.TOPIC,
                }
                nodes.append(topic)
                lft += 1
                for video_index in range(20):
                    nodes.append(
                        {
                            "id": uuid.uuid4().hex,
                            "lft": lft,
                            "rght": lft + 1,
                            "level": 2,
                            "parent_id": topic["id"],
                            "kind": content_kinds.VIDEO,
                            "lang_id": language_ids[video_index % 5],
                        }
                    )
                    lft += 2
                topic["rght"] = lft
                lft += 1
            root["rght"] = lft
            models.ContentNode.objects.bulk_create(
                models.ContentNode(
                    tree_id=tree_id,
                    channel_id=channel_id,
                    content_id=uuid.uuid4().hex,
                    title="title",
                    available=True,
                    **node,
                )
                for node in nodes
            )
            models.ChannelMetadata.objects.create(
                id=channel_id, name="Languages", root_id=root["id"], public=True
            )
            roots.append(root["id"])
        with connection.cursor() as cursor:
            cursor.execute(f"ANALYZE {models.ContentNode._meta.db_table}")
            cursor.execute(f"ANALYZE {models.ChannelMetadata._meta.db_table}")
        return roots

    def test_base_languages_topic_index_seek(self):
        self._insert_language_trees()
        queryset = ContentNodeFilter(
            {"base_languages": "es"},
            queryset=models.ContentNode.objects.filter(available=True),
        ).qs
        self.assertRegex(
            queryset[:25].explain(),
            re.compile(
                r"SubPlan.*Index Scan using kolibri_pub_tree_lang_lft_idx", re.DOTALL
            ),
        )

    def test_base_languages_channel_index_seek(self):
        self._insert_language_trees()
        queryset = ChannelMetadataFilter(
            {"base_languages": "es", "include_coach_content": "false"},
            queryset=models.ChannelMetadata.objects.all(),
        ).qs
        self.assertIn("kolibri_pub_tree_lang_lft_idx", queryset.explain())

    def _make_node(
        self,
        channel_id,
        kind,
        lang_id,
        parent=None,
        available=True,
        title=None,
        **fields,
    ):
        return models.ContentNode.objects.create(
            id=uuid.uuid4().hex,
            channel_id=channel_id,
            content_id=uuid.uuid4().hex,
            title=title or lang_id or "No language",
            kind=kind,
            lang_id=lang_id,
            parent=parent,
            available=available,
            **fields,
        )

    def test_contentnode_base_languages_filter(self):
        language_ids = (
            "es",
            "es-ES",
            "es-MX",
            "es-419",
            "en",
            "fr",
            "ful",
            "fuv",
            "nya",
            "swa",
            "yor",
        )
        channel_id = uuid.uuid4().hex
        root = self._make_node(channel_id, content_kinds.TOPIC, "en")
        resources = {
            language_id: self._make_node(
                channel_id, content_kinds.VIDEO, language_id, root
            )
            for language_id in (*language_ids, None)
        }
        unavailable_topic = self._make_node(channel_id, content_kinds.TOPIC, None, root)
        self._make_node(
            channel_id,
            content_kinds.VIDEO,
            "es",
            unavailable_topic,
            available=False,
        )
        coach_topic = self._make_node(channel_id, content_kinds.TOPIC, None, root)
        coach_video = self._make_node(
            channel_id, content_kinds.VIDEO, "es-MX", coach_topic, coach_content=True
        )
        other_id = uuid.uuid4().hex
        other_root = self._make_node(other_id, content_kinds.TOPIC, "en")
        self._make_node(other_id, content_kinds.VIDEO, "en", other_root)
        channels = f"{channel_id},{other_id}"

        def list_ids(**params):
            response = self._get(
                reverse("publiccontentnode-list"),
                data={"channels": channels, **params},
            )
            self.assertEqual(response.status_code, 200)
            return [node["id"] for node in response.data]

        spanish = [resources[code].id for code in ("es", "es-ES", "es-MX", "es-419")]
        spanish_with_coach = [root.id, coach_topic.id, coach_video.id, *spanish]
        for codes, expected in (
            ("es", spanish_with_coach),
            ("es,fr", [*spanish_with_coach, resources["fr"].id]),
            ("ff", [root.id, resources["ful"].id, resources["fuv"].id]),
            ("ny", [root.id, resources["nya"].id]),
            ("sw", [root.id, resources["swa"].id]),
            ("yo", [root.id, resources["yor"].id]),
        ):
            with self.subTest(codes=codes):
                self.assertCountEqual(list_ids(base_languages=codes), expected)

        self.assertCountEqual(
            list_ids(base_languages="es", include_coach_content="false"),
            [root.id, *spanish],
        )

        tree_url = reverse("publiccontentnode_tree-detail", kwargs={"pk": root.id})
        response = self._get(tree_url, data={"base_languages": "fr"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["id"], root.id)
        self.assertEqual(
            [child["id"] for child in response.data["children"]["results"]],
            [resources["fr"].id],
        )
        response = self._get(tree_url, data={"base_languages": "de"})
        self.assertEqual(response.status_code, 404)

        response = self._get(
            reverse("publiccontentnode-list"),
            data={"base_languages": "zz", "max_results": 5},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["results"], [])

    def _fixture_resources(self):
        return models.ContentNode.objects.filter(tree_id=self.root.tree_id).exclude(
            kind=content_kinds.TOPIC
        )

    def _list_channel_names(self, **params):
        response = self._get(reverse("publicchannel-list"), data=params)
        self.assertEqual(response.status_code, 200)
        return [channel["name"] for channel in response.data]

    def _assert_channel_listed_only_when_its_tree_matches(
        self, tagged_node, tagged_fields, listed_by_coach
    ):
        self._fixture_resources().update(lang_id="en")
        models.ContentNode.objects.filter(id=tagged_node.id).update(
            lang_id="es-MX", **tagged_fields
        )
        tree_url = reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
        for include_coach_content, listed in listed_by_coach.items():
            params = {
                "base_languages": "es",
                "include_coach_content": include_coach_content,
            }
            with self.subTest(params=params):
                self.assertEqual(
                    self.channel_data["name"] in self._list_channel_names(**params),
                    listed,
                )
                response = self._get(tree_url, data=params)
                self.assertEqual(response.status_code, 200 if listed else 404)

    def test_base_language_channel_unlisted_when_only_topic_tagged(self):
        self._assert_channel_listed_only_when_its_tree_matches(
            self.root, {}, {"true": False, "false": False}
        )

    def test_base_language_channel_unlisted_for_learners_when_only_coach_content(self):
        self._assert_channel_listed_only_when_its_tree_matches(
            self._fixture_resources().first(),
            {"coach_content": True},
            {"true": True, "false": False},
        )

    def test_base_language_channel_unlisted_when_only_unavailable(self):
        self._assert_channel_listed_only_when_its_tree_matches(
            self._fixture_resources().first(),
            {"available": False},
            {"true": False, "false": False},
        )

    def test_channelmetadata_base_languages_filter(self):
        models.ContentNode.objects.filter(
            id=self._fixture_resources().first().id
        ).update(lang_id="es")
        for language_id in ("fr", "en"):
            channel_id = uuid.uuid4().hex
            root = self._make_node(channel_id, content_kinds.TOPIC, language_id)
            self._make_node(channel_id, content_kinds.VIDEO, language_id, root)
            models.ChannelMetadata.objects.create(
                id=channel_id, name=f"{language_id} resources", root=root, public=True
            )

        self.assertCountEqual(
            self._list_channel_names(base_languages="es,fr"),
            [self.channel_data["name"], "fr resources"],
        )

    def test_channelmetadata_base_languages_without_match_skips_channel_versions(self):
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(self._list_channel_names(base_languages="de"), [])

        for query in queries.captured_queries:
            self.assertNotIn("contentcuration_channelversion", query["sql"])

    def test_contentnode_base_languages_with_label_filter(self):
        resource = self._fixture_resources().first()
        activity = learning_activities.WATCH
        bitmask = contentnode_metadata_bitmasks["learning_activities"][activity]
        models.ContentNode.objects.filter(id=resource.id).update(lang_id="es")
        models.ContentNode.objects.filter(id__in=[resource.id, self.root.id]).update(
            **{bitmask["bitmask_field_name"]: bitmask["bits"]}
        )
        tree_url = reverse("publiccontentnode_tree-detail", kwargs={"pk": self.root.id})
        for url, extra in (
            (reverse("publiccontentnode-list"), {}),
            (reverse("publiccontentnode-list"), {"max_results": 1}),
            (reverse("publiccontentnode-list"), {"language_variant": "es-MX"}),
            (
                reverse("publiccontentnode-list"),
                {"language_variant": "es-MX", "max_results": 1},
            ),
            (tree_url, {}),
        ):
            params = {"base_languages": "es", "learning_activities": activity, **extra}
            with self.subTest(url=url, params=params):
                response = self._get(url, data=params)
                self.assertEqual(response.status_code, 200)

        self.assertIn(
            resource.id,
            self._list_ids(base_languages="es", learning_activities=activity),
        )

    def _make_variant_channel(self, resources, name="Variants"):
        root = self._make_node(
            uuid.uuid4().hex, content_kinds.TOPIC, None, title="root"
        )
        models.ChannelMetadata.objects.create(
            id=root.channel_id, name=name, root=root, public=True
        )
        nodes = {"root": root}
        for title, language_id in resources:
            nodes[title] = self._make_node(
                root.channel_id, content_kinds.VIDEO, language_id, root, title=title
            )
        return nodes

    def _follow_more(self, **params):
        ids = []
        for _ in range(20):
            response = self._get(reverse("publiccontentnode-list"), data=params)
            self.assertEqual(response.status_code, 200)
            ids.extend(node["id"] for node in response.data["results"])
            if response.data["more"] is None:
                return ids
            params = response.data["more"].dict()
        raise self.failureException("more did not end within 20 pages")

    VARIANT_RESOURCES = (
        ("es-1", "es"),
        ("es-ES-1", "es-ES"),
        ("fr-1", "fr"),
        ("en-1", "en"),
        ("es-AR-1", "es-AR"),
        ("es-419-1", "es-419"),
        ("es-MX-1", "es-MX"),
        ("es-ES-2", "es-ES"),
        ("es-MX-2", "es-MX"),
        ("es-419-2", "es-419"),
        ("pt-BR-1", "pt-BR"),
        ("pt-PT-1", "pt-PT"),
        ("zh-Hant-1", "zh-Hant"),
        ("zh-Hans-CN-1", "zh-Hans-CN"),
        ("zh-Hans-1", "zh-Hans"),
        ("zh-TW-1", "zh-TW"),
        ("zh-CN-1", "zh-CN"),
    )

    def test_language_variant_orders_list_by_rank_across_pages(self):
        nodes = self._make_variant_channel(self.VARIANT_RESOURCES)
        for variant, base_languages, expected in (
            (
                "es-MX",
                "es",
                "root es-MX-1 es-MX-2 es-AR-1 es-419-1 es-419-2 es-1 es-ES-1 es-ES-2",
            ),
            (
                "es-419",
                "es",
                "root es-419-1 es-419-2 es-AR-1 es-MX-1 es-MX-2 es-1 es-ES-1 es-ES-2",
            ),
            (
                "es-es",
                "es",
                "root es-ES-1 es-ES-2 es-1 es-AR-1 es-419-1 es-MX-1 es-MX-2 es-419-2",
            ),
            ("pt-br", "pt", "root pt-BR-1 pt-PT-1"),
            ("pt-mz", "pt", "root pt-PT-1 pt-BR-1"),
            (
                "zh-hans",
                "zh",
                "root zh-Hans-1 zh-Hans-CN-1 zh-CN-1 zh-Hant-1 zh-TW-1",
            ),
            ("en", "en,fr", "root fr-1 en-1"),
        ):
            with self.subTest(variant=variant):
                self.assertEqual(
                    self._follow_more(
                        base_languages=base_languages,
                        language_variant=variant,
                        channels=nodes["root"].channel_id,
                        max_results=2,
                    ),
                    [nodes[title].id for title in expected.split()],
                )

    def test_language_variant_ranks_topics_by_visible_descendants(self):
        nodes = self._make_variant_channel(())
        root = nodes["root"]
        for topic, resources in (
            ("spain", (("spain-es-ES", "es-ES", False),)),
            ("mexico", (("mexico-es-MX", "es-MX", False),)),
            (
                "coach",
                (("coach-es-MX", "es-MX", True), ("coach-es-ES", "es-ES", False)),
            ),
        ):
            nodes[topic] = self._make_node(
                root.channel_id, content_kinds.TOPIC, None, root, title=topic
            )
            for title, language_id, coach_content in resources:
                nodes[title] = self._make_node(
                    root.channel_id,
                    content_kinds.VIDEO,
                    language_id,
                    nodes[topic],
                    title=title,
                    coach_content=coach_content,
                )
        self.assertEqual(
            self._follow_more(
                base_languages="es",
                language_variant="es-MX",
                include_coach_content="false",
                channels=root.channel_id,
                max_results=2,
            ),
            [
                nodes[title].id
                for title in (
                    "root",
                    "mexico",
                    "mexico-es-MX",
                    "spain",
                    "spain-es-ES",
                    "coach",
                    "coach-es-ES",
                )
            ],
        )

    def test_language_variant_ignored_outside_its_base_language(self):
        nodes = self._make_variant_channel(self.VARIANT_RESOURCES)
        channel_id = nodes["root"].channel_id
        for topic, language_ids in (("english", ("en",)), ("mixed", ("en", "es-MX"))):
            parent = self._make_node(
                channel_id, content_kinds.TOPIC, None, nodes["root"], title=topic
            )
            for language_id in language_ids:
                self._make_node(
                    channel_id,
                    content_kinds.VIDEO,
                    language_id,
                    parent,
                    title=f"{topic}-{language_id}",
                )
        for params in ({}, {"base_languages": "en"}):
            params = {**params, "channels": channel_id, "max_results": 2}
            with self.subTest(params=params):
                self.assertEqual(
                    self._follow_more(language_variant="es-MX", **params),
                    self._follow_more(**params),
                )

    def test_language_variant_reuses_labels_cache_key(self):
        nodes = self._make_variant_channel(self.VARIANT_RESOURCES)
        params = {
            "base_languages": "es",
            "channels": nodes["root"].channel_id,
            "max_results": 2,
        }
        unranked = self._get(reverse("publiccontentnode-list"), data=params)
        self._make_node(
            nodes["root"].channel_id,
            content_kinds.VIDEO,
            "es-NI",
            nodes["root"],
            title="es-NI-1",
        )
        ranked = self._get(
            reverse("publiccontentnode-list"),
            data={**params, "language_variant": "es-MX"},
        )
        self.assertEqual(ranked.data["labels"], unranked.data["labels"])

    ES_MX_REGIONAL_TIER = r"\{(es-419|es-AR|es-NI)(,(es-419|es-AR|es-NI)){2}\}"

    def test_language_variant_topic_index_seeks(self):
        self._insert_language_trees()
        with CaptureQueriesContext(connection) as queries:
            self._get(
                reverse("publiccontentnode-list"),
                data={
                    "base_languages": "es",
                    "language_variant": "es-MX",
                    "max_results": 25,
                },
            )
        (page_sql,) = (
            query["sql"]
            for query in queries.captured_queries
            if 'ORDER BY "variant_lft"' in query["sql"]
        )
        with connection.cursor() as cursor:
            cursor.execute(f"EXPLAIN {page_sql}")
            plan = "\n".join(row for row, in cursor.fetchall())
        self.assertRegex(
            plan,
            r"Index Scan using kolibri_pub_tree_lang_lft_idx .*\n"
            r".*Index Cond: \(\(tree_id = .*\(lang_id\)::text = 'es-MX'::text\)",
        )
        self.assertRegex(
            plan,
            rf"Index Cond: .*\(lang_id\)::text = ANY \('{self.ES_MX_REGIONAL_TIER}'",
        )

    def _make_named_variant_channels(self):
        channels = (
            ("coach", (("coach-es-419", "es-419"), ("coach-es-ES", "es-ES"))),
            ("es", (("es-1", "es"), ("es-en", "en"))),
            ("es-419", (("es-419-1", "es-419"), ("es-419-en", "en"))),
            ("es-ES", (("es-ES-1", "es-ES"),)),
            ("es-MX", (("es-MX-1", "es-MX"),)),
        )
        for name, resources in channels:
            self._make_variant_channel(resources, name=name)
        models.ContentNode.objects.filter(title="coach-es-419").update(
            coach_content=True
        )
        return [name for name, _ in channels]

    def _listed_variant_channels(self, channels, params):
        return [name for name in self._list_channel_names(**params) if name in channels]

    def test_language_variant_orders_channel_list_by_rank(self):
        channels = self._make_named_variant_channels()
        for include_coach_content, expected in (
            ("true", "coach es-419 es-MX es es-ES"),
            ("false", "es-419 es-MX coach es es-ES"),
        ):
            params = {
                "base_languages": "es",
                "language_variant": "es-419",
                "include_coach_content": include_coach_content,
            }
            with self.subTest(params=params):
                self.assertEqual(
                    self._listed_variant_channels(channels, params),
                    expected.split(),
                )

    def test_language_variant_orders_channel_list_across_pages(self):
        channels = self._make_named_variant_channels()
        params = {"base_languages": "es", "language_variant": "es-419", "page_size": 2}
        listed = []
        page = 1
        total_pages = 1
        while page <= total_pages:
            response = self._get(
                reverse("publicchannel-list"), data={**params, "page": page}
            )
            self.assertEqual(response.status_code, 200)
            listed.extend(
                item["name"]
                for item in response.data["results"]
                if item["name"] in channels
            )
            total_pages = response.data["total_pages"]
            page += 1
        self.assertEqual(listed, "coach es-419 es-MX es es-ES".split())

    def test_language_variant_keeps_channel_order_outside_its_base_language(self):
        channels = self._make_named_variant_channels()
        for params in (
            {},
            {"base_languages": "en"},
            {"base_languages": "es", "language_variant": "es"},
        ):
            with self.subTest(params=params):
                self.assertEqual(
                    self._listed_variant_channels(
                        channels, {"language_variant": "es-419", **params}
                    ),
                    self._listed_variant_channels(
                        channels,
                        {
                            key: value
                            for key, value in params.items()
                            if key != "language_variant"
                        },
                    ),
                )

    def test_language_variant_channel_tiers_are_literal_ids(self):
        self._insert_language_trees()
        queryset = ChannelMetadataFilter(
            {
                "base_languages": "es",
                "language_variant": "es-MX",
                "include_coach_content": "false",
            },
            queryset=models.ChannelMetadata.objects.all(),
        ).qs
        plan = queryset.explain()
        self.assertIn("(lang_id)::text = 'es-MX'::text", plan)
        self.assertRegex(
            plan, rf"\(lang_id\)::text = ANY \('{self.ES_MX_REGIONAL_TIER}'"
        )
        self.assertNotIn("lower(", plan)

    def test_contentnode_modality_filter(self):
        lesson, _ = self._mark_lesson_and_course()

        self.assertEqual(self._list_ids(modality=modalities.LESSON), {lesson.id})

    def test_contentnode_exclude_modalities_filter(self):
        lesson, course = self._mark_lesson_and_course()

        self.assertEqual(
            self._list_ids(exclude_modalities=modalities.COURSE),
            self._available_ids() - {course.id},
        )
        self.assertEqual(
            self._list_ids(
                exclude_modalities="{},{}".format(modalities.COURSE, modalities.LESSON)
            ),
            self._available_ids() - {course.id, lesson.id},
        )

    def test_contentnode_exclude_course_ancestry_filter(self):
        course = self.root.get_children().first()
        self._set_modality(course, modalities.COURSE)
        self._insert_tree()
        descendant_ids = set(course.get_descendants().values_list("id", flat=True))

        self.assertEqual(
            self._list_ids(exclude_course_ancestry=True),
            self._available_ids() - descendant_ids,
        )
        self.assertEqual(
            self._list_ids(exclude_course_ancestry=False), self._available_ids()
        )

    def test_contentnode_tree_filter_pagination(self):
        builder = self._insert_tree(levels=1, num_children=20)
        root = models.ContentNode.objects.get(id=builder.root_node["id"])
        children = list(root.get_children())
        self._set_modality(children[1], modalities.COURSE)

        seen = []
        params = {"depth": 1, "exclude_modalities": modalities.COURSE}
        while params:
            response = self._get(
                reverse("publiccontentnode_tree-detail", kwargs={"pk": root.id}),
                data=params,
            )
            seen.extend(node["id"] for node in response.data["children"]["results"])
            more = response.data["children"]["more"]
            params = more and more["params"]

        self.assertEqual(seen, [c.id for c in children if c != children[1]])

    def test_contentnode_contains_quiz_filter(self):
        quiz = models.ContentNode.objects.exclude(kind=content_kinds.TOPIC).first()
        self._set_modality(quiz, modalities.QUIZ)
        self._insert_tree()

        self.assertEqual(
            self._list_ids(contains_quiz=True),
            set(quiz.get_ancestors(include_self=True).values_list("id", flat=True)),
        )
        self.assertEqual(self._list_ids(contains_quiz="false"), self._available_ids())

    def test_contentnode_contains_quiz_filter_ignores_coach_quizzes_for_learners(self):
        quiz = self._fixture_resources().first()
        models.ContentNode.objects.filter(id=quiz.id).update(
            modality=modalities.QUIZ, coach_content=True
        )
        params = {"contains_quiz": "true", "kind": content_kinds.TOPIC}

        self.assertEqual(
            self._list_ids(include_coach_content="true", **params),
            set(quiz.get_ancestors().values_list("id", flat=True)),
        )
        self.assertEqual(self._list_ids(include_coach_content="false", **params), set())

    def test_contentnode_search(self):
        photo, resp = models.ContentNode.objects.exclude(
            kind=content_kinds.TOPIC
        ).order_by("lft")[:2]
        models.ContentNode.objects.filter(id=photo.id).update(
            title="Photosynthesis basics", description="Chlorophyll absorbs light"
        )
        models.ContentNode.objects.filter(id=resp.id).update(
            title="Energy", description="Cellular respiration"
        )
        cases = [
            # terms match across fields
            ({"search": "photosynthesis chlorophyll"}, {photo.id}),
            # every term must match
            ({"search": "photosynthesis respiration"}, set()),
            ({"search": '"photosynthesis basics"'}, {photo.id}),
            ({"search": '"basics photosynthesis"'}, set()),
            # stopwords dropped
            ({"search": "which respiration"}, {resp.id}),
            ({"keywords": "respiration"}, {resp.id}),
            # search > question > keywords
            (
                {
                    "search": "photosynthesis",
                    "question": "respiration",
                    "keywords": "respiration",
                },
                {photo.id},
            ),
            ({"question": "photosynthesis", "keywords": "respiration"}, {photo.id}),
        ]
        for params, expected in cases:
            with self.subTest(**params):
                self.assertEqual(self._list_ids(**params), expected)

    def test_contentnode_search_punctuation_only_is_unfiltered(self):
        self.assertEqual(self._list_ids(search="!?,"), self._available_ids())
        self.assertEqual(self._list_ids(keywords="!?,"), self._available_ids())

    def test_prerequisite_for_filter(self):
        response = self.client.get(
            reverse("publiccontentnode-list"),
            data={"prerequisite_for": self.has_prereq.id},
        )
        self.assertEqual(response.data[0]["id"], self.is_prereq.id)

    def test_has_prerequisite_filter(self):
        response = self.client.get(
            reverse("publiccontentnode-list"),
            data={"has_prerequisite": self.is_prereq.id},
        )
        self.assertEqual(response.data[0]["id"], self.has_prereq.id)

    def test_related_filter(self):
        self.has_prereq.related.add(self.is_prereq)
        response = self.client.get(
            reverse("publiccontentnode-list"), data={"related": self.has_prereq.id}
        )
        self.assertEqual(response.data[0]["id"], self.is_prereq.id)

    def test_contentnode_retrieve(self):
        node = models.ContentNode.objects.all().first()
        response = self.client.get(
            reverse("publiccontentnode-detail", kwargs={"pk": node.id})
        )
        self.assertEqual(response.data["id"], node.id)

    def test_contentnode_ids(self):
        nodes = models.ContentNode.objects.all()[:2]
        response = self.client.get(
            reverse("publiccontentnode-list"),
            data={"ids": ",".join([n.id for n in nodes])},
        )
        self.assertEqual(len(response.data), 2)
        for i, node in enumerate(nodes):
            self.assertEqual(response.data[i]["title"], node.title)

    def test_contentnode_parent(self):
        parent = models.ContentNode.objects.filter(kind=content_kinds.TOPIC).first()
        children = parent.get_children()
        response = self.client.get(
            reverse("publiccontentnode-list"),
            data={"parent": parent.id, "include_coach_content": False},
        )
        self.assertEqual(len(response.data), children.count())
        for i in range(len(children)):
            self.assertEqual(response.data[i]["title"], children[i].title)

    def test_contentnode_tags(self):
        tags = ["tag_1", "tag_2", "tag_3"]
        for tag_name in tags:
            tag = models.ContentTag.objects.create(
                id=uuid.uuid4().hex, tag_name=tag_name
            )
            self.root.tags.add(tag)

        response = self.client.get(
            reverse("publiccontentnode-detail", kwargs={"pk": self.root.id})
        )
        # added by channel builder
        tags.append(OKAY_TAG)
        self.assertEqual(set(response.data["tags"]), set(tags))

    def test_channelmetadata_list(self):
        response = self.client.get(reverse("publicchannel-list", kwargs={}))
        self.assertEqual(response.data[0]["name"], "testing")

    def test_channelmetadata_list_headers(self):
        channel = models.ChannelMetadata.objects.get()
        channel.last_updated = datetime.datetime.now()
        channel.save()
        response = self.client.get(reverse("publicchannel-list", kwargs={}))
        self._assert_headers(response, channel.last_updated)

    def test_channelmetadata_retrieve(self):
        data = models.ChannelMetadata.objects.values()[0]
        response = self.client.get(
            reverse("publicchannel-detail", kwargs={"pk": data["id"]})
        )
        self.assertEqual(response.data["name"], "testing")

    def test_channelmetadata_retrieve_headers(self):
        channel = models.ChannelMetadata.objects.get()
        channel.last_updated = datetime.datetime.now()
        channel.save()
        response = self.client.get(
            reverse("publicchannel-detail", kwargs={"pk": channel.id})
        )
        self._assert_headers(response, channel.last_updated)

    def test_channelmetadata_langfield(self):
        data = models.ChannelMetadata.objects.first()
        root_lang = models.Language.objects.first()
        data.root.lang = root_lang
        data.root.save()

        response = self.client.get(
            reverse("publicchannel-detail", kwargs={"pk": data.id})
        )
        self.assertEqual(response.data["lang_code"], root_lang.lang_code)
        self.assertEqual(response.data["lang_name"], root_lang.native_name)

    def test_channelmetadata_langfield_none(self):
        data = models.ChannelMetadata.objects.first()

        response = self.client.get(
            reverse("publicchannel-detail", kwargs={"pk": data.id})
        )
        self.assertEqual(response.data["lang_code"], None)
        self.assertEqual(response.data["lang_name"], None)

    def test_channelmetadata_content_available_param_filter_lowercase_true(self):
        response = self.client.get(reverse("publicchannel-list"), {"available": "true"})
        self.assertEqual(response.data[0]["id"], self.channel_data["id"])

    def test_channelmetadata_content_available_param_filter_uppercase_true(self):
        response = self.client.get(reverse("publicchannel-list"), {"available": True})
        self.assertEqual(response.data[0]["id"], self.channel_data["id"])

    def test_channelmetadata_content_unavailable_param_filter_false(self):
        models.ContentNode.objects.all().update(available=False)
        response = self.client.get(reverse("publicchannel-list"), {"available": False})
        self.assertEqual(response.data[0]["id"], self.channel_data["id"])

    def test_channelmetadata_content_available_field_true(self):
        response = self.client.get(reverse("publicchannel-list"))
        self.assertEqual(response.data[0]["available"], True)

    def test_channelmetadata_content_available_field_false(self):
        models.ContentNode.objects.all().update(available=False)
        response = self.client.get(reverse("publicchannel-list"))
        self.assertEqual(response.data[0]["available"], False)

    def test_channelmetadata_exercise_filters(self):
        # Has nothing else for that matter...
        no_exercise_channel = models.ContentNode.objects.create(
            pk="6a406ac66b224106aa2e93f73a94333d",
            channel_id="f8ec4a5d14cd4716890999da596032d2",
            content_id="ded4a083e75f4689b386fd2b706e792a",
            kind="topic",
            title="no exercise channel",
        )
        models.ChannelMetadata.objects.create(
            id="63acff41781543828861ade41dbdd7ff",
            name="no exercise channel metadata",
            root=no_exercise_channel,
            public=True,
        )
        models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=self.channel_data["id"],
            content_id=uuid.uuid4().hex,
            kind="exercise",
            title="exercise",
            parent=self.root,
            available=True,
        )
        no_filter_response = self.client.get(reverse("publicchannel-list"))
        self.assertEqual(len(no_filter_response.data), 2)
        for param in ("has_exercise", "contains_exercise"):
            with self.subTest(param=param):
                response = self.client.get(reverse("publicchannel-list"), {param: True})
                self.assertEqual(
                    [c["name"] for c in response.data], [self.channel_data["name"]]
                )

    def test_channelmetadata_public_filter_default_true(self):
        community_channel = models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=uuid.uuid4().hex,
            content_id=uuid.uuid4().hex,
            kind="topic",
            title="community channel",
        )
        models.ChannelMetadata.objects.create(
            id=uuid.uuid4().hex,
            name="community channel metadata",
            root=community_channel,
            # community channel
            public=False,
        )

        # By default, only public channels should be returned
        response = self.client.get(reverse("publicchannel-list"))
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["name"], self.channel_data["name"])
        self.assertTrue(response.data[0]["public"])

    def test_channelmetadata_public_filter_explicit_true(self):
        community_channel = models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=uuid.uuid4().hex,
            content_id=uuid.uuid4().hex,
            kind="topic",
            title="community channel 2",
        )
        models.ChannelMetadata.objects.create(
            id=uuid.uuid4().hex,
            name="community channel metadata 2",
            root=community_channel,
            public=False,
        )

        # Explicitly request only public channels
        response = self.client.get(reverse("publicchannel-list"), {"public": True})
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["name"], self.channel_data["name"])
        self.assertTrue(response.data[0]["public"])

    def test_channelmetadata_public_filter_explicit_false(self):
        community_channel = models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=uuid.uuid4().hex,
            content_id=uuid.uuid4().hex,
            kind="topic",
            title="community channel 3",
        )
        community_metadata = models.ChannelMetadata.objects.create(
            id=uuid.uuid4().hex,
            name="community channel metadata 3",
            root=community_channel,
            public=False,
        )

        # Explicitly request only community channels
        response = self.client.get(reverse("publicchannel-list"), {"public": False})
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["name"], community_metadata.name)
        self.assertFalse(response.data[0]["public"])

    def test_channelmetadata_public_filter_mixed_channels(self):
        community_channel1 = models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=uuid.uuid4().hex,
            content_id=uuid.uuid4().hex,
            kind="topic",
            title="community channel 4",
        )
        models.ChannelMetadata.objects.create(
            id=uuid.uuid4().hex,
            name="community channel metadata 4",
            root=community_channel1,
            public=False,
        )

        community_channel2 = models.ContentNode.objects.create(
            pk=uuid.uuid4().hex,
            channel_id=uuid.uuid4().hex,
            content_id=uuid.uuid4().hex,
            kind="topic",
            title="community channel 5",
        )
        models.ChannelMetadata.objects.create(
            id=uuid.uuid4().hex,
            name="community channel metadata 5",
            root=community_channel2,
            public=False,
        )

        # Test public filter
        public_response = self.client.get(
            reverse("publicchannel-list"), {"public": True}
        )
        self.assertEqual(len(public_response.data), 1)
        self.assertTrue(public_response.data[0]["public"])

        # Test community filter
        community_response = self.client.get(
            reverse("publicchannel-list"), {"public": False}
        )
        self.assertEqual(len(community_response.data), 2)
        for channel in community_response.data:
            self.assertFalse(channel["public"])

    def test_filtering_coach_content_anon(self):
        response = self.client.get(
            reverse("publiccontentnode-list"),
            data={"include_coach_content": False},
        )
        total = models.ContentNode.objects.filter(coach_content=False).count()
        self.assertEqual(len(response.data), total)

    def tearDown(self):
        """
        clean up files/folders created during the test
        """
        cache.clear()
        super(ContentNodeAPITestCase, self).tearDown()

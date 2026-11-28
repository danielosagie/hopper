import os
from pathlib import Path
import unittest

from hopper_sdk import Hopper


class ClientTest(unittest.TestCase):
    def setUp(self):
        self.url = os.environ["HOPPER_URL"]
        self.token = Path(os.environ["HOPPER_TOKEN_FILE"]).read_text().strip()
        self.hopper = Hopper(self.token, self.url + "/")

    def test_all_four_verbs(self):
        listing = "https://fixture.invalid/wizard"
        page = self.hopper.see(listing)
        self.assertTrue(page["ok"], page["error"])
        session = page["data"]["sessionId"]
        self.addCleanup(self.hopper.close, session)
        title = next(field for field in page["data"]["json"] if field["label"] == "Title")
        self.assertTrue(self.hopper.see({"sessionId": session})["ok"])
        edit = self.hopper.act(session, [{"op": "fill", "id": title["id"], "value": "Fixture shirt"}])
        self.assertTrue(edit["ok"], edit["error"])
        self.assertTrue(edit["proof"][0]["verified"])
        schema = {"type": "object", "properties": {"title": {"type": "string"}}, "required": ["title"]}
        result = self.hopper.extract({"sessionId": session}, schema)
        self.assertEqual(result["data"], {"title": "Fixture shirt"})
        self.assertEqual(result["proof"][0]["path"], "/title")
        run = self.hopper.run(
            "Open the first Engineer job at this company, fill the application with this profile, stop before submit.",
            url="https://jobs.lever.co/f8-fixture",
            data={"first": "Taylor", "last": "Fixture", "email": "test@example.com",
                  "website": "https://example.com", "country": "United States", "sponsor": "No"},
        )
        self.assertTrue(run["ok"], run["error"])
        self.assertEqual(run["data"]["stop"]["label"], "Submit application")
        self.assertTrue(run["data"]["stop"]["verified"])

    def test_errors_keep_the_api_envelope(self):
        result = Hopper("wrong token", self.url).see("https://fixture.invalid/wizard")
        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "unauthorized")
        self.assertTrue(result["error"]["fix"])
        self.assertTrue(self.hopper.see("https://fixture.invalid/wizard", keep_open=False)["ok"])
        result = self.hopper.see("https://outside-fixture.invalid/")
        self.assertEqual(result["error"]["code"], "offline_only")


if __name__ == "__main__":
    unittest.main()

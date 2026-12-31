import unittest
from studio_gpu import validate


class StudioValidation(unittest.TestCase):
    job = dict(mode="generate", prompt="mountains", width=1920, height=1080, seed=42, strength=100)

    def test_native_hd(self):
        validate(self.job)
        self.assertEqual((self.job["width"]//8, self.job["height"]//8), (240, 135))

    def test_bounds(self):
        for fields in [dict(prompt=" "),dict(width=8192),dict(mode="custom"),dict(seed=-1),dict(strength=101)]:
            with self.assertRaises(ValueError):
                validate({**self.job, **fields})
